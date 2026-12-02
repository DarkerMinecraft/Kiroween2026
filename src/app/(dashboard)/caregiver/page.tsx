/**
 * Caregiver_Dashboard page (RSC) — `/caregiver` (Req 9).
 *
 * A React Server Component that resolves the Better Auth session, loads the
 * Caregiver's actively linked Seniors (Add senior form when none), and — when a
 * Senior is selected via the `?senior=` search param — loads and renders that
 * Senior's status, Setup_Checklist, phone numbers, consent and subscription,
 * the Caregiver's contact numbers, Call_Records, Known_Contacts and blocked
 * numbers, all scoped by `assertCareLink` inside {@link loadSeniorDetail}
 * (Req 9.1-9.4, 9.8).
 *
 * All data loading happens server-side through the loaders in
 * `src/lib/dashboard/caregiver.ts`; the interactive controls are small client
 * components. A load failure in {@link loadSeniorDetail} (including an
 * unauthorized Senior) throws and is caught by the sibling `error.tsx`, which
 * never renders another Senior's data (Req 9.4, 9.7).
 *
 * Next.js App Router requires the page component to be the file's default
 * export; per the workspace rule's file-convention exception it is defined as
 * an arrow-function const and default-exported.
 */

import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BlockedNumbersManager } from "@/components/dashboard/blocked-numbers-manager";
import { CallRecordRow } from "@/components/dashboard/call-record-row";
import { KnownContactsManager } from "@/components/dashboard/known-contacts-manager";
import { ProtectionStatus } from "@/components/dashboard/protection-status";
import { MabelMark } from "@/components/landing/site-nav";
import { auth } from "@/lib/auth";
import { ensureCaregiverRole } from "@/lib/authz";
import { ROLES, type SubscriptionState } from "@/lib/constants";
import {
  loadLinkedSeniors,
  loadLinkedSeniorStatuses,
  loadSeniorDetail,
  type SeniorDetail,
} from "@/lib/dashboard/caregiver";
import { UNMET_CONDITIONS, type UnmetCondition } from "@/lib/dashboard/forwarding-conditions";
import { CHECKLIST_STEP_KEYS, type ChecklistStepKey } from "@/lib/dashboard/setup-checklist";
import { AddSeniorForm } from "./_components/add-senior-form";
import { ConsentSubscriptionControls } from "./_components/consent-subscription-controls";
import { ContactNumbersManager } from "./_components/contact-numbers-manager";
import { PersonalNumberForm } from "./_components/personal-number-form";
import { ProtectionNumberControls } from "./_components/protection-number-controls";
import { StatusBadge } from "./_components/status-badge";

/** Human-readable labels for each Subscription state. */
const SUBSCRIPTION_LABELS: Record<SubscriptionState, string> = {
  active: "Active",
  past_due: "Past due",
  canceled: "Canceled",
  incomplete: "Incomplete",
  trial: "Trial",
};

/** Labels for each Setup_Checklist step. */
const CHECKLIST_LABELS: Record<ChecklistStepKey, string> = {
  personal_number: "Save the senior's personal number",
  protection_number: "Get a protection number",
  consent: "Record the senior's consent",
  subscription: "Start the subscription",
  contact_number: "Save your own contact number",
};

/** Explanations for each unmet Forwarding_Gate condition. */
const UNMET_LABELS: Record<UnmetCondition, string> = {
  [UNMET_CONDITIONS.consent]: "Consent has not been recorded.",
  [UNMET_CONDITIONS.subscription]: "There is no active subscription.",
};

const PANEL = "rounded-2xl border border-line bg-card p-5";
const H2 = "font-serif text-xl font-medium tracking-[-0.02em]";
const MONO_LABEL = "font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase";

/** Full detail for the selected, linked Senior (Req 9.3). */
const SeniorDetailPanel = ({
  caregiverUserId,
  detail,
}: {
  caregiverUserId: string;
  detail: SeniorDetail;
}) => (
  <div className="space-y-7">
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-serif text-3xl font-medium tracking-[-0.02em] min-[900px]:text-4xl">
          {detail.senior.name ?? detail.senior.email}
        </h2>
        <StatusBadge status={detail.status} />
      </div>
      {detail.senior.name ? (
        <p className="font-mono text-xs tracking-[0.08em] text-muted-foreground">
          {detail.senior.email}
        </p>
      ) : null}
      <ProtectionStatus
        provisioningState={detail.protectionNumber.provisioningState}
        e164Number={detail.protectionNumber.e164Number}
      />
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-body">
        <div className="flex items-baseline gap-2">
          <dt className={MONO_LABEL}>Subscription</dt>
          <dd>
            {detail.subscription.state
              ? SUBSCRIPTION_LABELS[detail.subscription.state]
              : "No subscription"}
          </dd>
        </div>
        <div className="flex items-baseline gap-2">
          <dt className={MONO_LABEL}>Call forwarding</dt>
          <dd>{detail.forwardingActive ? "Active" : "Not active"}</dd>
        </div>
      </dl>
    </div>

    {detail.caregiverContactNumbers.length === 0 ? (
      <div
        role="alert"
        className="rounded-2xl border border-lamp bg-lamp/15 px-5 py-4 text-sm leading-normal text-ink"
      >
        You have no contact number saved. Add one below so you can be reached
        when a call looks like a scam. It is required before you can record
        consent or subscribe.
      </div>
    ) : null}

    <div className="grid gap-5 min-[1100px]:grid-cols-2">
      <section aria-labelledby="setup-h" className={PANEL}>
        <h3 id="setup-h" className={`${H2} mb-3`}>
          Setup checklist
        </h3>
        <ul className="divide-y divide-line text-sm">
          {detail.checklist.map((step) => (
            <li key={step.key} className="flex items-center gap-3 py-2.5">
              <span
                className={`w-14 shrink-0 font-mono text-[11px] tracking-[0.1em] uppercase ${
                  step.status === "done" ? "text-muted-foreground" : "text-lamp-text"
                }`}
              >
                {step.status === "done" ? "Done" : "To do"}
              </span>
              <span className={step.status === "done" ? "text-body" : "text-ink"}>
                {CHECKLIST_LABELS[step.key]}
              </span>
            </li>
          ))}
        </ul>
        {detail.unmetConditions.length > 0 ? (
          <div className="mt-3 rounded-xl bg-sand px-4 py-3 text-sm">
            <p className="font-semibold">Call forwarding is not active yet</p>
            <ul className="mt-1 list-disc pl-5 text-body">
              {detail.unmetConditions.map((condition) => (
                <li key={condition}>{UNMET_LABELS[condition]}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="numbers-h" className={PANEL}>
        <h3 id="numbers-h" className={`${H2} mb-3`}>
          Phone numbers
        </h3>
        <div className="space-y-6">
          <PersonalNumberForm
            seniorId={detail.senior.id}
            maskedPersonalNumber={detail.maskedPersonalNumber}
          />
          <ProtectionNumberControls
            seniorId={detail.senior.id}
            provisioningState={detail.protectionNumber.provisioningState}
            protectionNumber={detail.protectionNumber.e164Number}
            hasPersonalNumber={detail.maskedPersonalNumber !== null}
            maskedEscalationTarget={detail.maskedEscalationTarget}
          />
        </div>
      </section>

      <section aria-labelledby="consent-h" className={PANEL}>
        <h3 id="consent-h" className={`${H2} mb-3`}>
          Consent and subscription
        </h3>
        <ConsentSubscriptionControls
          seniorId={detail.senior.id}
          hasValidConsent={
            detail.checklist.find((s) => s.key === CHECKLIST_STEP_KEYS.consent)
              ?.status === "done"
          }
          hasProtectionNumber={detail.protectionNumber.e164Number !== null}
          subscriptionState={detail.subscription.state}
          familyPlanPriceCents={detail.familyPlanPriceCents}
        />
      </section>

      <section aria-labelledby="contact-numbers-h" className={PANEL}>
        <h3 id="contact-numbers-h" className={H2}>
          Your contact numbers
        </h3>
        <p className="mt-1 mb-3 text-sm text-muted-foreground">
          Where we call you when a call looks like a scam.
        </p>
        <ContactNumbersManager numbers={detail.caregiverContactNumbers} />
      </section>
    </div>

    <div className="grid gap-7 min-[1100px]:grid-cols-[minmax(0,1fr)_320px]">
      <section aria-labelledby="calls-h" className="min-w-0">
        <div className="flex items-baseline justify-between gap-3">
          <h3 id="calls-h" className="font-serif text-2xl font-medium tracking-[-0.02em]">
            Call history
          </h3>
          <span className="text-[13px] text-muted-foreground">Most recent first</span>
        </div>
        {detail.callRecords.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No calls recorded yet.</p>
        ) : (
          <ol className="mt-4 flex flex-col gap-3">
            {detail.callRecords.map((record) => (
              <CallRecordRow key={record.id} record={record} />
            ))}
          </ol>
        )}
      </section>

      <div className="flex min-w-0 flex-col gap-5">
        <section id="contacts" aria-labelledby="contacts-h" className={PANEL}>
          <h3 id="contacts-h" className={`${H2} mb-3`}>
            Contacts
          </h3>
          <KnownContactsManager
            caregiverUserId={caregiverUserId}
            seniorId={detail.senior.id}
            contacts={detail.knownContacts}
          />
        </section>

        <section id="blocked" aria-labelledby="blocked-h" className={PANEL}>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 id="blocked-h" className={H2}>
              Blocked numbers
            </h3>
            <span className="text-[13px] text-muted-foreground">Never ring</span>
          </div>
          <p className="mb-3 text-sm text-muted-foreground">
            Calls from these numbers never ring the senior.
          </p>
          <BlockedNumbersManager
            caregiverUserId={caregiverUserId}
            seniorId={detail.senior.id}
            blockedNumbers={detail.blockedNumbers}
          />
        </section>
      </div>
    </div>
  </div>
);

/**
 * Reads the Better Auth session and `searchParams` at request time, so under
 * Cache Components this route can't be prerendered. Keep it a blocking server
 * render.
 */
export const instant = false;

/**
 * The Caregiver_Dashboard page. Resolves the session and Caregiver role, loads
 * linked Seniors, and renders either the Add senior form, the Senior list, or
 * the selected Senior's detail.
 */
const CaregiverDashboardPage = async (
  props: PageProps<"/caregiver">,
) => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/");

  // Role gate: only Caregivers may view the Caregiver_Dashboard (Req 1.6).
  // A role-less account (e.g. signed up before profiles were created at
  // sign-up) is backfilled as a Caregiver; Senior/Partner accounts are not.
  const role = await ensureCaregiverRole(session.user.id);
  if (role !== ROLES.caregiver) redirect("/");

  const caregiverUserId = session.user.id;
  const [seniors, statuses] = await Promise.all([
    loadLinkedSeniors(caregiverUserId),
    loadLinkedSeniorStatuses(caregiverUserId),
  ]);

  const { senior: selectedParam } = await props.searchParams;
  const selectedSeniorId = Array.isArray(selectedParam)
    ? selectedParam[0]
    : selectedParam;

  // Only load detail for a Senior that appears in the linked list; a param for
  // an unlinked Senior still passes through loadSeniorDetail's assertCareLink,
  // which throws and is caught by error.tsx (Req 9.4).
  const detail = selectedSeniorId
    ? await loadSeniorDetail(caregiverUserId, selectedSeniorId)
    : null;

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-paper text-ink min-[900px]:flex-row">
      <aside className="flex flex-col gap-6 bg-ink p-5 text-white min-[900px]:w-64 min-[900px]:shrink-0">
        <Link href="/" className="flex items-center gap-2.5 text-white no-underline">
          <MabelMark size={30} />
          <span className="font-serif text-[22px] font-semibold">Mabel</span>
        </Link>
        {seniors.length > 0 ? (
          <nav aria-label="Linked seniors">
            <p className="mb-2.5 font-mono text-[11px] tracking-[0.1em] text-white/60">
              PROTECTING
            </p>
            <ul className="flex flex-col gap-1">
              {seniors.map((senior) => {
                const isSelected = senior.id === selectedSeniorId;
                const status = statuses[senior.id];
                return (
                  <li key={senior.id}>
                    <Link
                      href={`/caregiver?senior=${senior.id}`}
                      aria-current={isSelected ? "page" : undefined}
                      className={`flex min-h-12 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[15px] text-white no-underline ${
                        isSelected
                          ? "border border-white/15 bg-white/10"
                          : "text-white/80 hover:bg-white/5"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 rounded-full ${
                          isSelected ? "bg-lamp" : "bg-white/30"
                        }`}
                      />
                      <span className="min-w-0 space-y-1">
                        <span className="block truncate">{senior.name ?? senior.email}</span>
                        {senior.name ? (
                          <span className="block truncate text-xs text-white/60">
                            {senior.email}
                          </span>
                        ) : null}
                        {status ? <StatusBadge status={status} /> : null}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        ) : null}
      </aside>

      <main className="min-w-0 flex-1 px-4 py-6 min-[900px]:px-11 min-[900px]:py-9">
        <header className="mb-7">
          <p className="font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">
            Mabel
          </p>
          <h1 className="mt-2 font-serif text-3xl font-medium tracking-[-0.02em]">
            Caregiver dashboard
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage call protection for the seniors you care for.
          </p>
        </header>

        {seniors.length === 0 ? (
          <section aria-labelledby="add-first-h" className={PANEL}>
            <h2 id="add-first-h" className={H2}>
              Add your first senior
            </h2>
            <p className="mt-2 mb-5 text-sm text-muted-foreground">
              You are not linked to any seniors yet. Add a senior to start
              protecting their calls.
            </p>
            <AddSeniorForm />
          </section>
        ) : (
          <div className="space-y-7">
            {detail ? (
              <SeniorDetailPanel caregiverUserId={caregiverUserId} detail={detail} />
            ) : (
              <section className={PANEL}>
                <p className="text-sm text-muted-foreground">
                  Select a senior to view their call history, contacts, and
                  protection status.
                </p>
              </section>
            )}
            <details className={PANEL}>
              <summary className="flex min-h-11 cursor-pointer items-center font-serif text-lg font-medium tracking-[-0.02em]">
                Add another senior
              </summary>
              <div className="mt-4">
                <AddSeniorForm />
              </div>
            </details>
          </div>
        )}
      </main>
    </div>
  );
};

export default CaregiverDashboardPage;
