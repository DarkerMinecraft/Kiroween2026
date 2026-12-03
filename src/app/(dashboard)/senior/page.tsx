import { loadSeniorHome, type SeniorHomeData } from "@/lib/dashboard/senior-home";
import {
  cardContrastClass,
  contrastClass,
  textSizeClass,
} from "@/lib/dashboard/senior-theme";
import { FORWARDING_STATES, ROLES } from "@/lib/constants";
import { requireRole } from "@/lib/require-role";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { SettingsLink } from "@/components/dashboard/settings-link";
import { AcceptanceBanner } from "@/components/dashboard/acceptance-banner";
import { cn } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { prisma } from "@/lib/prisma";
import { AccountCard } from "./account-card";
import { BlockedNumbersCard } from "./blocked-numbers-card";
import { CallCaregiverButton } from "./call-caregiver-button";
import { PreferencesForm } from "./preferences-form";

/**
 * Senior_Dashboard (`/senior`).
 *
 * A React Server Component that resolves the Better Auth session, loads the
 * authenticated Senior's data with `loadSeniorHome` (scoped to that account
 * only), and renders it with the Senior's stored preferences: text size,
 * contrast mode, display-name greeting and section visibility (Req 10.1-10.8,
 * 10.11). Everything inside sizes itself in `em` so the root text size applies
 * to all text, and the layout stacks in one column so it works at 320 px
 * (Req 10.14).
 *
 * If the loader throws, the error propagates to the sibling `error.tsx`
 * boundary, which never shows another Senior's data (Req 10.15). An
 * unauthenticated request is sent to the sign-in page.
 *
 * Next.js requires the page component to be the file's default export; it is
 * defined as an arrow-function const and default-exported per the App Router
 * file-convention exception.
 */

const formatTimestamp = (value: Date): string =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);

/** Section card sized in `em` so it follows the Senior's text size. */
const SectionCard = ({
  title,
  description,
  contrast,
  children,
}: {
  title: string;
  description?: string;
  contrast: string;
  children: React.ReactNode;
}) => (
  <Card className={cn("text-[1em]", cardContrastClass(contrast))}>
    <CardHeader>
      <CardTitle className="text-[1.2em]">{title}</CardTitle>
      {description && (
        <CardDescription className="text-[0.9em]">{description}</CardDescription>
      )}
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);

const ProtectionCard = ({
  protection,
  contrast,
}: {
  protection: SeniorHomeData["protection"];
  contrast: string;
}) => {
  const isActive = protection.forwardingStatus === FORWARDING_STATES.active;
  return (
    <SectionCard title="Your protection" contrast={contrast}>
      <dl className="space-y-3">
        <div>
          <dt className="text-[0.9em] text-muted-foreground">Call screening</dt>
          <dd className="font-semibold">
            {isActive ? "On: your calls are being checked" : "Off"}
          </dd>
        </div>
        <div>
          <dt className="text-[0.9em] text-muted-foreground">Your protection number</dt>
          <dd className="font-semibold break-all">
            {protection.protectionNumber ?? "Not set up yet"}
          </dd>
        </div>
        <div>
          <dt className="text-[0.9em] text-muted-foreground">Give this number to others</dt>
          <dd className="font-semibold break-all">
            {protection.protectionNumber ?? "Not set up yet"}
          </dd>
        </div>
        <div>
          <dt className="text-[0.9em] text-muted-foreground">Who we call if something looks wrong</dt>
          <dd className="font-semibold break-words">
            {protection.escalationTarget
              ? `${protection.escalationTarget.name} (${protection.escalationTarget.maskedNumber})`
              : "No one is saved yet"}
          </dd>
        </div>
      </dl>
    </SectionCard>
  );
};

const TodayCard = ({
  today,
  contrast,
}: {
  today: SeniorHomeData["today"];
  contrast: string;
}) => {
  const items = [
    { label: "Received", value: today.received },
    { label: "Screened", value: today.screened },
    { label: "Blocked", value: today.blocked },
    { label: "Flagged", value: today.flagged },
  ];
  return (
    <SectionCard title="Today" description="The last 24 hours." contrast={contrast}>
      <dl className="grid grid-cols-2 gap-3">
        {items.map((item) => (
          <div key={item.label} className="rounded-md ring-1 ring-foreground/20 p-3">
            <dt className="text-[0.9em] text-muted-foreground">{item.label}</dt>
            <dd className="text-[1.5em] font-semibold">{item.value}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
};

const RecentCallsCard = ({
  calls,
  contrast,
}: {
  calls: SeniorHomeData["calls"];
  contrast: string;
}) => (
  <SectionCard title="Recent calls" description="Newest first." contrast={contrast}>
    {calls.length === 0 ? (
      <p>No calls have been received yet.</p>
    ) : (
      <ul className="divide-y divide-foreground/20">
        {calls.map((call) => (
          <li key={call.id} className="space-y-1 py-3">
            <p className="font-semibold break-words">{call.callerName ?? call.callerNumber}</p>
            {call.callerName && (
              <p className="text-[0.9em] text-muted-foreground break-all">{call.callerNumber}</p>
            )}
            <p className="text-[0.9em] text-muted-foreground">{formatTimestamp(call.timestamp)}</p>
            <p className="flex flex-wrap items-center gap-2">
              <span>{call.outcomeLabel}</span>
              {call.isFlagged && (
                <span className="rounded-md bg-destructive/15 px-2 py-0.5 text-[0.9em] font-semibold text-destructive ring-1 ring-destructive/40">
                  Scam warning
                </span>
              )}
            </p>
          </li>
        ))}
      </ul>
    )}
  </SectionCard>
);

const KnownContactsCard = ({
  contacts,
  contrast,
}: {
  contacts: SeniorHomeData["knownContacts"];
  contrast: string;
}) => (
  <SectionCard
    title="Known contacts"
    description="People whose calls reach you without screening."
    contrast={contrast}
  >
    {contacts.length === 0 ? (
      <p>You have no known contacts yet.</p>
    ) : (
      <ul className="divide-y divide-foreground/20">
        {contacts.map((contact) => (
          <li key={contact.id} className="py-3">
            <p className="font-semibold break-words">
              {contact.displayName ?? contact.e164Number}
            </p>
            {contact.displayName && (
              <p className="text-[0.9em] text-muted-foreground break-all">{contact.e164Number}</p>
            )}
          </li>
        ))}
      </ul>
    )}
  </SectionCard>
);

/**
 * Reads the Better Auth session at request time, so under Cache Components this
 * route can't be prerendered. Keep it a blocking server render.
 */
export const instant = false;

const SeniorDashboardPage = async () => {
  const { userId } = await requireRole(ROLES.senior);

  const data = await loadSeniorHome(userId);
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, verificationPhoneNumber: true, phoneVerified: true },
  });
  const { preferences, protection } = data;
  const contrast = preferences.contrastMode;

  return (
    <div
      className={cn(
        "min-h-screen bg-background text-foreground",
        textSizeClass(preferences.textSize),
        contrastClass(contrast),
      )}
    >
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-heading text-[1.5em] font-semibold break-words">
            {preferences.displayName ? `Hello, ${preferences.displayName}` : "Hello"}
          </h1>
          <div className="flex flex-wrap items-center gap-3">
            <SettingsLink />
            <SignOutButton />
          </div>
        </header>

        <AcceptanceBanner />

        {protection.escalationTarget && <CallCaregiverButton />}

        <ProtectionCard protection={protection} contrast={contrast} />
        <TodayCard today={data.today} contrast={contrast} />

        {preferences.showRecentCalls && (
          <RecentCallsCard calls={data.calls} contrast={contrast} />
        )}
        {preferences.showKnownContacts && (
          <KnownContactsCard contacts={data.knownContacts} contrast={contrast} />
        )}

        <SectionCard
          title="Blocked numbers"
          description="Calls from these numbers are stopped."
          contrast={contrast}
        >
          <BlockedNumbersCard blockedNumbers={data.blockedNumbers} />
        </SectionCard>

        {account && (
          <SectionCard title="My account" description="Your password and phone number." contrast={contrast}>
            <AccountCard
              email={account.email}
              phoneNumber={account.verificationPhoneNumber}
              phoneVerified={account.phoneVerified}
            />
          </SectionCard>
        )}

        <SectionCard title="My settings" contrast={contrast}>
          <PreferencesForm
            textSize={preferences.textSize}
            contrastMode={preferences.contrastMode}
            displayName={preferences.displayName}
            showKnownContacts={preferences.showKnownContacts}
            showRecentCalls={preferences.showRecentCalls}
          />
        </SectionCard>
      </main>
    </div>
  );
};

export default SeniorDashboardPage;
