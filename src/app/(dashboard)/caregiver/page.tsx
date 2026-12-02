/**
 * Caregiver_Dashboard page (RSC) â€” `/caregiver` (Req 9).
 *
 * A React Server Component that resolves the Better Auth session, loads the
 * Caregiver's actively linked Seniors (empty state when none), and â€” when a
 * Senior is selected via the `?senior=` search param â€” loads and renders that
 * Senior's Call_Records, Call_Reports, Known_Contacts, Protection_Number
 * provisioning status, and Subscription state, all scoped by `assertCareLink`
 * inside {@link loadSeniorDetail} (Req 9.1-9.4, 9.8).
 *
 * All data loading happens server-side through the loaders in
 * `src/lib/dashboard/caregiver.ts`; the only client surface is the small
 * {@link KnownContactsManager} control (Req 9.5-9.7). A load failure in
 * {@link loadSeniorDetail} (including an unauthorized Senior) throws and is
 * caught by the sibling `error.tsx`, which never renders another Senior's data
 * (Req 9.4, 9.7).
 *
 * Next.js App Router requires the page component to be the file's default
 * export; per the workspace rule's file-convention exception it is defined as
 * an arrow-function const and default-exported.
 */

import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { KnownContactsManager } from "@/components/dashboard/known-contacts-manager";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { BlockedNumbersManager } from "@/components/dashboard/blocked-numbers-manager";
import { auth } from "@/lib/auth";
import { LocalTime } from "@/components/dashboard/local-time";
import {
  NO_MESSAGE_TEXT,
  chooseOutcomeValue,
  deriveRiskLabel,
  isMessageTaken,
  parseReportDetails,
} from "@/lib/dashboard/call-display";
import { labelForDisposition } from "@/lib/dashboard/disposition-labels";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import { ensureCaregiverRole } from "@/lib/authz";
import { AddSeniorForm } from "./_components/add-senior-form";
import { ConsentSubscriptionControls } from "./_components/consent-subscription-controls";
import { ContactNumbersManager } from "./_components/contact-numbers-manager";
import { PersonalNumberForm } from "./_components/personal-number-form";
import { ProtectionNumberControls } from "./_components/protection-number-controls";
import { StatusBadge } from "./_components/status-badge";
import { CHECKLIST_STEP_KEYS, type ChecklistStepKey } from "@/lib/dashboard/setup-checklist";
import { UNMET_CONDITIONS, type UnmetCondition } from "@/lib/dashboard/forwarding-conditions";
import { ROLES, type ProvisioningState, type SubscriptionState } from "@/lib/constants";
import {
  loadLinkedSeniors,
  loadLinkedSeniorStatuses,
  loadSeniorDetail,
  type CallRecordView,
  type SeniorDetail,
} from "@/lib/dashboard/caregiver";

/** Human-readable labels for each Protection_Number provisioning state (Req 9.8). */
const PROVISIONING_LABELS: Record<ProvisioningState, string> = {
  none: "Not provisioned",
  provisioning: "Provisioningâ€¦",
  active: "Active",
  releasing: "Releasingâ€¦",
  failed: "Failed",
};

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

/**
 * Renders a single Call_Record row with its caller identifier, timestamps,
 * outcome, Risk_Assessment, and (when available) the AI Call_Report summary
 * (Req 9.3). Calls the Listener flagged get a red accent and the label
 * "Scam warning" with the highest flagged score.
 */
const CallRecordRow = ({ record }: { record: CallRecordView }) => {
  const risk = deriveRiskLabel(record);
  const parsed = parseReportDetails(record.report?.reasonText);
  const outcomeInput = {
    screeningOutcome: record.screeningOutcome,
    disposition: record.disposition,
    sessionOutcome: record.sessionOutcome,
    reportOutcome: parsed.outcome,
  };
  const messageTaken = isMessageTaken(outcomeInput);

  return (
    <li
      className={`space-y-1 px-4 py-3 ${
        risk.isWarning ? "border-l-4 border-red-700 bg-red-50 dark:bg-red-950/40" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-4">
        <span className="truncate text-sm font-medium">
          {record.knownContactName ?? maskPhoneNumber(record.callerNumber)}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          <LocalTime iso={record.startedAt.toISOString()} />
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>Outcome: {labelForDisposition(chooseOutcomeValue(outcomeInput))}</span>
        {record.screeningOutcome !== record.disposition && !messageTaken ? (
          <span>Screening: {labelForDisposition(record.screeningOutcome)}</span>
        ) : null}
        {risk.text ? (
          <span
            className={
              risk.isWarning ? "font-semibold text-red-800 dark:text-red-300" : undefined
            }
          >
            Risk: {risk.text}
          </span>
        ) : null}
      </div>
      {messageTaken ? (
        <div className="space-y-0.5 text-xs">
          <p className="font-medium">Message</p>
          <p className="whitespace-pre-line text-muted-foreground">
            {parsed.message ?? NO_MESSAGE_TEXT}
          </p>
        </div>
      ) : null}
      {record.report ? (
        record.report.available ? (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>Purpose: {record.report.statedPurpose}</p>
            <p className="whitespace-pre-line">{record.report.reasonText}</p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Report unavailable for this call.
          </p>
        )
      ) : null}
    {record.flaggedEvents.length > 0 ? (
      <div className="space-y-1 text-xs">
        <p className="font-medium">Flagged during the call</p>
        <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
          {record.flaggedEvents.map((event) => (
            <li key={event.id}>
              {event.redFlagSentence}
              {event.riskScore !== null ? ` (risk ${event.riskScore})` : ""}
            </li>
          ))}
        </ul>
      </div>
    ) : null}
    </li>
  );
};

/**
 * Renders the full detail panel for the selected, linked Senior: Protection
 * status, Subscription, call history, and the Known_Contact manager (Req 9.3).
 */
const SeniorDetailPanel = ({
  caregiverUserId,
  detail,
}: {
  caregiverUserId: string;
  detail: SeniorDetail;
}) => (
  <div className="space-y-6">
    <Card>
      <CardHeader>
        <CardTitle>{detail.senior.name ?? detail.senior.email}</CardTitle>
        <CardDescription>{detail.senior.email}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-sm font-medium">Status</p>
          <StatusBadge status={detail.status} />
        </div>
        <div>
          <p className="text-sm font-medium">Protection number</p>
          <p className="text-sm text-muted-foreground">
            {PROVISIONING_LABELS[detail.protectionNumber.provisioningState]}
          </p>
        </div>
        <div>
          <p className="text-sm font-medium">Subscription</p>
          <p className="text-sm text-muted-foreground">
            {detail.subscription.state
              ? SUBSCRIPTION_LABELS[detail.subscription.state]
              : "No subscription"}
          </p>
        </div>
        <div>
          <p className="text-sm font-medium">Call forwarding</p>
          <p className="text-sm text-muted-foreground">
            {detail.forwardingActive ? "Active" : "Not active"}
          </p>
        </div>
      </CardContent>
    </Card>

    {detail.caregiverContactNumbers.length === 0 ? (
      <div
        role="alert"
        className="rounded-md border border-amber-600 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
      >
        You have no contact number saved. Add one below so you can be reached
        when a call looks like a scam. It is required before you can record
        consent or subscribe.
      </div>
    ) : null}

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Setup checklist</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="space-y-1 text-sm">
          {detail.checklist.map((step) => (
            <li key={step.key} className="flex items-center gap-2">
              <span
                className={
                  step.status === "done"
                    ? "font-medium text-green-800 dark:text-green-300"
                    : "font-medium text-amber-800 dark:text-amber-300"
                }
              >
                {step.status === "done" ? "Done" : "To do"}
              </span>
              <span>{CHECKLIST_LABELS[step.key]}</span>
            </li>
          ))}
        </ul>
        {detail.unmetConditions.length > 0 ? (
          <div className="rounded-md border p-3 text-sm">
            <p className="font-medium">Call forwarding is not active yet</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {detail.unmetConditions.map((condition) => (
                <li key={condition}>{UNMET_LABELS[condition]}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Phone numbers</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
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
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Consent and subscription</CardTitle>
      </CardHeader>
      <CardContent>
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
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your contact numbers</CardTitle>
        <CardDescription>
          Where we call you when a call looks like a scam.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ContactNumbersManager numbers={detail.caregiverContactNumbers} />
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Contacts</CardTitle>
      </CardHeader>
      <CardContent>
        <KnownContactsManager
          caregiverUserId={caregiverUserId}
          seniorId={detail.senior.id}
          contacts={detail.knownContacts}
        />
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Blocked numbers</CardTitle>
        <CardDescription>
          Calls from these numbers never ring the senior.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BlockedNumbersManager
          caregiverUserId={caregiverUserId}
          seniorId={detail.senior.id}
          blockedNumbers={detail.blockedNumbers}
        />
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="text-base">Call history</CardTitle>
        <CardDescription>Most recent calls first.</CardDescription>
      </CardHeader>
      <CardContent>
        {detail.callRecords.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No calls recorded yet.
          </p>
        ) : (
          <ul className="divide-y rounded-md border">
            {detail.callRecords.map((record) => (
              <CallRecordRow key={record.id} record={record} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  </div>
);

/**
 * The Caregiver_Dashboard page. Resolves the session and Caregiver role, loads
 * linked Seniors, and renders either the empty state, the Senior list, or the
 * selected Senior's detail.
 */
/**
 * Reads the Better Auth session and `searchParams` at request time, so under
 * Cache Components this route can't be prerendered. Keep it a blocking server
 * render.
 */
export const instant = false;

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
    <main className="mx-auto w-full max-w-5xl flex-1 p-6">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Caregiver dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Manage call protection for the seniors you care for.
        </p>
      </header>

      {seniors.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add your first senior</CardTitle>
            <CardDescription>
              You are not linked to any seniors yet. Add a senior to start
              protecting their calls.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AddSeniorForm />
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 md:grid-cols-[16rem_1fr]">
          <div className="space-y-4">
            <nav aria-label="Linked seniors">
              <ul className="divide-y rounded-md border">
                {seniors.map((senior) => {
                  const isSelected = senior.id === selectedSeniorId;
                  const status = statuses[senior.id];
                  return (
                    <li key={senior.id}>
                      <Link
                        href={`/caregiver?senior=${senior.id}`}
                        aria-current={isSelected ? "page" : undefined}
                        className={`block space-y-1 px-4 py-3 text-sm hover:bg-muted ${
                          isSelected ? "bg-muted font-medium" : ""
                        }`}
                      >
                        <span className="block truncate">
                          {senior.name ?? senior.email}
                        </span>
                        {senior.name ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {senior.email}
                          </span>
                        ) : null}
                        {status ? <StatusBadge status={status} /> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <details className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                Add another senior
              </summary>
              <div className="mt-3">
                <AddSeniorForm />
              </div>
            </details>
          </div>

          <section>
            {detail ? (
              <SeniorDetailPanel
                caregiverUserId={caregiverUserId}
                detail={detail}
              />
            ) : (
              <Card>
                <CardHeader>
                  <CardDescription>
                    Select a senior to view their call history, contacts, and
                    protection status.
                  </CardDescription>
                </CardHeader>
              </Card>
            )}
          </section>
        </div>
      )}
    </main>
  );
};

export default CaregiverDashboardPage;
