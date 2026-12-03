import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getDeletionPreview } from "@/app/actions/account-deletion";
import { getMyAcceptanceStatus } from "@/app/actions/acceptance";
import {
  listMySubscriptions,
  type SubscriptionSettingsSummary,
} from "@/app/actions/settings-billing";
import { getLinkedSeniorsConsent } from "@/app/actions/settings-consent";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { ROLES } from "@/lib/constants";
import {
  cardContrastClass,
  contrastClass,
  textSizeClass,
} from "@/lib/dashboard/senior-theme";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import {
  LEGAL_BILLING_RETENTION_YEARS,
  LEGAL_LAST_UPDATED,
  LEGAL_PRIVACY_EMAIL,
  LEGAL_REQUEST_RESPONSE_DAYS,
  formatLegalDate,
} from "@/lib/legal";
import { requireAnyRole } from "@/lib/require-role";
import { dashboardPathForRole } from "@/lib/role-routing";
import {
  buildPrivacyMailto,
  currentTimeMs,
  formatDateUtc,
  signInIdentifier,
  visibleEmail,
  type PrivacyRequestType,
} from "@/lib/settings/account-display";
import { loadAccountSummary, type AccountSummary } from "@/lib/settings/account-summary";
import { AcceptButton } from "./_components/accept-button";
import { BillingPortalButton } from "./_components/billing-portal-button";
import { DeleteAccountDialog } from "./_components/delete-account-dialog";
import { DownloadDataButton } from "./_components/download-data-button";
import {
  CancelSubscriptionButton,
  KeepSubscriptionButton,
} from "./_components/subscription-buttons";
import { WithdrawConsentDialog } from "./_components/withdraw-consent-dialog";

/**
 * Reads the session at request time, so under Cache Components this route is a
 * blocking server render (the app's equivalent of `force-dynamic`, which
 * Cache Components does not allow). `/settings` is sent `Cache-Control:
 * no-store` from `next.config.ts`.
 */
export const instant = false;

const PANEL = "rounded-2xl border border-border bg-card p-5";
const H2 = "font-serif text-[1.25em] font-medium tracking-[-0.02em]";
const MONO_LABEL =
  "font-mono text-[0.7em] tracking-[0.1em] text-muted-foreground uppercase";
const LINK =
  "inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2";
const NOTICE = "rounded-xl bg-muted px-4 py-3";

const REQUEST_LINKS: ReadonlyArray<{ type: PrivacyRequestType; label: string }> = [
  { type: "correction", label: "Request a correction" },
  { type: "human_review", label: "Request human review of an automated result" },
  { type: "appeal", label: "Appeal a refused request" },
];

const STATE_LABELS: Readonly<Record<string, string>> = {
  active: "Active",
  past_due: "Past due",
  canceled: "Canceled",
  incomplete: "Incomplete",
  trial: "Trial",
};

const Section = ({
  id,
  title,
  className,
  children,
}: {
  id: string;
  title: string;
  className: string;
  children: ReactNode;
}) => (
  <section aria-labelledby={id} className={`${PANEL} ${className} min-w-0 space-y-4`}>
    <h2 id={id} className={H2}>
      {title}
    </h2>
    {children}
  </section>
);

const Fact = ({ label, value }: { label: string; value: ReactNode }) => (
  <div className="min-w-0">
    <dt className={MONO_LABEL}>{label}</dt>
    <dd className="break-words">{value}</dd>
  </div>
);

const verification = (verified: boolean) => (verified ? "Verified" : "Not verified");

const ExternalLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
    {children}
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);

const AccountSection = ({
  account,
  role,
  cardClass,
}: {
  account: AccountSummary;
  role: string;
  cardClass: string;
}) => {
  const email = visibleEmail(account.email);
  const identifier = signInIdentifier(account.email, account.username);
  return (
    <Section id="settings-account" title="Account" className={cardClass}>
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <Fact label="Name" value={account.name} />
        <Fact label="Role" value={<span className="capitalize">{role}</span>} />
        {account.username ? <Fact label="Username" value={account.username} /> : null}
        {email ? <Fact label="Email" value={email} /> : null}
        {!email && !account.username ? <Fact label="Sign-in" value={identifier} /> : null}
        <Fact label="Account created" value={formatDateUtc(account.createdAt)} />
        {email ? <Fact label="Email status" value={verification(account.emailVerified)} /> : null}
        {account.verificationPhone ? (
          <>
            <Fact label="Verification phone" value={maskPhoneNumber(account.verificationPhone)} />
            <Fact label="Phone status" value={verification(account.phoneVerified)} />
          </>
        ) : null}
        {account.linkCount !== null ? (
          <Fact
            label={role === ROLES.partner ? "Active members" : "Linked seniors"}
            value={account.linkCount}
          />
        ) : null}
      </dl>
    </Section>
  );
};

const ConsentBlock = ({
  account,
  linked,
}: {
  account: AccountSummary;
  linked: Awaited<ReturnType<typeof getLinkedSeniorsConsent>>;
}) => {
  if (account.senior) {
    const consent = account.senior.consent;
    return (
      <div className="space-y-3">
        <h3 className="font-semibold">Call screening consent</h3>
        {!consent ? (
          <p>You have not given consent to call screening yet.</p>
        ) : consent.withdrawn ? (
          <div className="space-y-2">
            <p>
              Consent withdrawn. Calls to the public number are no longer connected to you.
              Calls already processed are not affected.
            </p>
            <p>
              To give consent again, use the consent control on your{" "}
              <Link href="/senior" className={LINK}>
                dashboard
              </Link>
              .
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p>Consent given on {formatDateUtc(consent.consentedAt)}.</p>
            <WithdrawConsentDialog />
          </div>
        )}
      </div>
    );
  }
  if (linked.length === 0) return null;
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">Consent of the people you protect</h3>
      <p className="text-muted-foreground">Only each senior can withdraw their own consent.</p>
      <ul className="divide-y divide-border">
        {linked.map((item) => (
          <li key={item.seniorId} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
            <span className="min-w-0 break-words font-semibold">{item.displayName}</span>
            <span>
              {item.status === "given" && item.consentedAt
                ? `Given ${formatDateUtc(item.consentedAt)}`
                : item.status === "withdrawn"
                  ? "Withdrawn"
                  : "Not given"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

const LegalSection = ({
  account,
  acceptance,
  linked,
  cardClass,
}: {
  account: AccountSummary;
  acceptance: Awaited<ReturnType<typeof getMyAcceptanceStatus>>;
  linked: Awaited<ReturnType<typeof getLinkedSeniorsConsent>>;
  cardClass: string;
}) => {
  const identifier = signInIdentifier(account.email, account.username);
  const updated = formatLegalDate(LEGAL_LAST_UPDATED);
  return (
    <Section id="settings-legal" title="Legal and consent" className={cardClass}>
      <div className="space-y-2">
        <h3 className="font-semibold">Terms and Privacy Policy</h3>
        {acceptance?.legalVersion && acceptance.acceptedAt ? (
          <p>
            You accepted version {acceptance.legalVersion} on{" "}
            {formatDateUtc(acceptance.acceptedAt)}.
            {acceptance.acceptedOnUsersBehalf
              ? " A caregiver accepted this on your behalf when your account was created."
              : ""}
          </p>
        ) : (
          <p>No acceptance is recorded for your account yet.</p>
        )}
        {!acceptance?.isCurrent ? (
          <div role="status" className={`${NOTICE} space-y-3`}>
            <p>
              The Terms and Privacy Policy changed on {updated}. Please review and accept the
              updated documents.
            </p>
            <AcceptButton />
          </div>
        ) : null}
        <ul className="flex flex-wrap gap-x-6">
          <li>
            <ExternalLink href="/terms">Terms of Service</ExternalLink>
            <span className="text-muted-foreground"> · updated {updated}</span>
          </li>
          <li>
            <ExternalLink href="/privacy">Privacy Policy</ExternalLink>
            <span className="text-muted-foreground"> · updated {updated}</span>
          </li>
        </ul>
      </div>

      <ConsentBlock account={account} linked={linked} />

      <div className="space-y-2">
        <h3 className="font-semibold">Privacy requests</h3>
        <p>
          Write to{" "}
          <a href={`mailto:${LEGAL_PRIVACY_EMAIL}`} className={LINK}>
            {LEGAL_PRIVACY_EMAIL}
          </a>
          . We answer within {LEGAL_REQUEST_RESPONSE_DAYS} days.
        </p>
        <ul className="flex flex-col gap-x-6 min-[900px]:flex-row min-[900px]:flex-wrap">
          {REQUEST_LINKS.map((item) => (
            <li key={item.type}>
              <a
                href={buildPrivacyMailto(LEGAL_PRIVACY_EMAIL, item.type, identifier)}
                className={LINK}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          Mabel does not sell your personal data and does not share it for advertising.
        </p>
      </div>
    </Section>
  );
};

const DataSection = ({
  preview,
  cardClass,
}: {
  preview: Awaited<ReturnType<typeof getDeletionPreview>>;
  cardClass: string;
}) => (
  <Section id="settings-data" title="Your data" className={cardClass}>
    <div className="space-y-2">
      <h3 className="font-semibold">Download my data</h3>
      <p className="text-muted-foreground">
        A JSON file with the personal data Mabel holds about you. You can download up to 5 per
        hour.
      </p>
      <DownloadDataButton />
    </div>
    <div className="space-y-3">
      <h3 className="font-semibold">Delete my account</h3>
      <p>Deleting your account is permanent and cannot be undone.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Deleted: your profile, sign-in, contact numbers, preferences and sessions.</li>
        <li>Deleted for a senior: call records, reports, known and blocked numbers, consent.</li>
        <li>Subscriptions are cancelled and your protection number is released.</li>
        <li>
          Kept by law for {LEGAL_BILLING_RETENTION_YEARS} years: billing ids, plan, amounts and
          dates, without your name, email or phone number.
        </li>
      </ul>
      {preview.willOrphanSeniors.length > 0 ? (
        <div role="alert" className="rounded-2xl border border-lamp bg-lamp/15 px-5 py-4">
          <p className="font-semibold">These seniors would have no caregiver left:</p>
          <ul className="list-disc pl-5">
            {preview.willOrphanSeniors.map((senior) => (
              <li key={senior.seniorId} className="break-words">
                {senior.displayName}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <DeleteAccountDialog preview={preview} />
    </div>
  </Section>
);

const subscriptionTitle = (item: SubscriptionSettingsSummary) =>
  item.plan === "partner" ? "Partner plan" : "Family plan";

const SubscriptionItem = ({
  item,
  nowMs,
}: {
  item: SubscriptionSettingsSummary;
  nowMs: number;
}) => {
  const canceled = item.state === "canceled";
  const periodEndLabel = item.periodEndAt ? formatDateUtc(item.periodEndAt) : null;
  const endsAt = item.cancelAtPeriodEnd && !canceled;
  const canCancel =
    !endsAt && (item.state === "active" || item.state === "trial" || item.state === "past_due");
  const canKeep =
    endsAt && (!item.periodEndAt || item.periodEndAt.getTime() > nowMs);
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-semibold">{subscriptionTitle(item)}</p>
        <span className="rounded-full border border-border px-2.5 py-0.5 text-[0.8em] font-semibold">
          {STATE_LABELS[item.state] ?? item.state}
        </span>
      </div>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {item.assignedSeniorLabel ? (
          <Fact label="Protects" value={item.assignedSeniorLabel} />
        ) : null}
        {item.quantity !== null ? <Fact label="Billed quantity" value={item.quantity} /> : null}
        {item.monthlyPriceCents !== null ? (
          <Fact label="Price" value={`$${(item.monthlyPriceCents / 100).toFixed(2)} per month`} />
        ) : null}
        {!canceled && periodEndLabel ? (
          <Fact label={endsAt ? "Ends on" : "Renews on"} value={periodEndLabel} />
        ) : null}
      </dl>
      {item.periodEndUnavailable ? (
        <p className={NOTICE}>The end date could not be loaded. Showing the saved status.</p>
      ) : null}
      {canceled ? (
        <p className="text-muted-foreground">
          This subscription has ended. To protect someone again, add protection from your{" "}
          <Link href="/caregiver" className={LINK}>
            dashboard
          </Link>
          .
        </p>
      ) : null}
      {canCancel ? (
        <CancelSubscriptionButton
          subscriptionId={item.subscriptionId}
          periodEndLabel={periodEndLabel}
        />
      ) : null}
      {canKeep ? (
        <KeepSubscriptionButton
          subscriptionId={item.subscriptionId}
          periodEndLabel={periodEndLabel}
        />
      ) : null}
    </li>
  );
};

const BillingSection = ({
  subscriptions,
  nowMs,
  dashboardPath,
  cardClass,
}: {
  subscriptions: SubscriptionSettingsSummary[];
  nowMs: number;
  dashboardPath: string;
  cardClass: string;
}) => (
  <Section id="settings-billing" title="Billing" className={cardClass}>
    {subscriptions.length === 0 ? (
      <p>
        You have no subscription yet. Add protection from your{" "}
        <Link href={dashboardPath} className={LINK}>
          dashboard
        </Link>
        .
      </p>
    ) : (
      <ul className="divide-y divide-border">
        {subscriptions.map((item) => (
          <SubscriptionItem key={item.subscriptionId} item={item} nowMs={nowMs} />
        ))}
      </ul>
    )}
    <BillingPortalButton />
  </Section>
);

const PayerSection = ({
  names,
  cardClass,
}: {
  names: readonly string[];
  cardClass: string;
}) => (
  <Section id="settings-payer" title="Who pays for your protection" className={cardClass}>
    {names.length > 0 ? (
      <p className="break-words">Your protection is paid for by {names.join(", ")}.</p>
    ) : (
      <p>We do not have a caregiver or partner on record for your protection.</p>
    )}
  </Section>
);

const Page = async () => {
  const { userId, role } = await requireAnyRole();
  const isSenior = role === ROLES.senior;
  const isAccountHolder = !isSenior;

  const [account, acceptance, preview, subscriptions, linked] = await Promise.all([
    loadAccountSummary(userId, role),
    getMyAcceptanceStatus(),
    getDeletionPreview(),
    isAccountHolder ? listMySubscriptions() : Promise.resolve([]),
    role === ROLES.caregiver ? getLinkedSeniorsConsent() : Promise.resolve([]),
  ]);
  if (!account) redirect("/post-auth");

  const nowMs = currentTimeMs();
  const dashboardPath = dashboardPathForRole(role);
  const textSize = account.senior ? textSizeClass(account.senior.textSize) : "text-base";
  const contrast = account.senior ? contrastClass(account.senior.contrastMode) : "";
  const cardClass = account.senior ? cardContrastClass(account.senior.contrastMode) : "";

  return (
    <main
      className={`${textSize} ${contrast} min-h-screen flex-1 bg-background text-foreground`}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 min-[900px]:px-6 min-[900px]:py-9">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className={MONO_LABEL}>Mabel</p>
            <h1 className="font-serif text-[1.9em] font-medium tracking-[-0.02em]">Settings</h1>
            <Link href={dashboardPath} className={LINK}>
              Back to dashboard
            </Link>
          </div>
          <SignOutButton />
        </header>

        <AccountSection account={account} role={role} cardClass={cardClass} />
        <LegalSection
          account={account}
          acceptance={acceptance}
          linked={linked}
          cardClass={cardClass}
        />
        <DataSection preview={preview} cardClass={cardClass} />
        {isAccountHolder ? (
          <BillingSection
            subscriptions={subscriptions}
            nowMs={nowMs}
            dashboardPath={dashboardPath}
            cardClass={cardClass}
          />
        ) : (
          <PayerSection names={account.senior?.payerNames ?? []} cardClass={cardClass} />
        )}
      </div>
    </main>
  );
};

export default Page;
