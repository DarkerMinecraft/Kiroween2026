/**
 * Caregiver_Dashboard page (RSC) — `/caregiver` (Req 9).
 *
 * A React Server Component that resolves the Better Auth session, loads the
 * Caregiver's actively linked Seniors (empty state when none), and — when a
 * Senior is selected via the `?senior=` search param — loads and renders that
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
  loadSeniorDetail,
  type SeniorDetail,
} from "@/lib/dashboard/caregiver";

/** Human-readable labels for each Subscription state. */
const SUBSCRIPTION_LABELS: Record<SubscriptionState, string> = {
  active: "Active",
  past_due: "Past due",
  canceled: "Canceled",
  incomplete: "Incomplete",
  trial: "Trial",
};

const PANEL = "rounded-2xl border border-line bg-card p-5";
const H2 = "font-serif text-xl font-medium tracking-[-0.02em]";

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
      <h2 className="font-serif text-3xl font-medium tracking-[-0.02em] min-[900px]:text-4xl">
        {detail.senior.name ?? detail.senior.email}
      </h2>
      {detail.senior.name ? (
        <p className="font-mono text-xs tracking-[0.08em] text-muted-foreground">
          {detail.senior.email}
        </p>
      ) : null}
      <ProtectionStatus
        provisioningState={detail.protectionNumber.provisioningState}
        e164Number={detail.protectionNumber.e164Number}
      />
      <p className="text-sm text-body">
        Subscription:{" "}
        {detail.subscription.state
          ? SUBSCRIPTION_LABELS[detail.subscription.state]
          : "No subscription"}
      </p>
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
  const seniors = await loadLinkedSeniors(caregiverUserId);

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
        <nav aria-label="Linked seniors">
          <p className="mb-2.5 font-mono text-[11px] tracking-[0.1em] text-white/60">
            PROTECTING
          </p>
          {seniors.length === 0 ? (
            <p className="text-sm text-white/70">No linked seniors</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {seniors.map((senior) => {
                const isSelected = senior.id === selectedSeniorId;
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
                      <span className="min-w-0">
                        <span className="block truncate">{senior.name ?? senior.email}</span>
                        {senior.name ? (
                          <span className="block truncate text-xs text-white/60">
                            {senior.email}
                          </span>
                        ) : null}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>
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
          <section className={PANEL}>
            <h2 className={H2}>No linked seniors</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              You are not linked to any seniors yet. Add a senior to start
              protecting their calls.
            </p>
          </section>
        ) : detail ? (
          <SeniorDetailPanel caregiverUserId={caregiverUserId} detail={detail} />
        ) : (
          <section className={PANEL}>
            <p className="text-sm text-muted-foreground">
              Select a senior to view their call history, contacts, and
              protection status.
            </p>
          </section>
        )}
      </main>
    </div>
  );
};

export default CaregiverDashboardPage;
