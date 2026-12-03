# Design Document

## Overview

Mabel has no in-app place for a signed-in User to see their own account, confirm they accepted the current legal documents, exercise privacy rights, or manage billing. This feature adds one role-agnostic `/settings` page and the Server Actions behind it, built entirely from pieces that already exist: Better Auth sessions, `resolveRole`/`requireRole`, the Stripe wrapper (`src/lib/stripe.ts`), the billing webhook reconciler (`/api/billing/webhook`), the forwarding gate (`isForwardingActive`), and the Prisma schema's existing tables.

Four capabilities land together because they share the same page shell and the same authorization pattern (session → role → scoped data):

1. **Legal acceptance** — a new `AcceptanceRecord` table and actions that stamp acceptance at registration and let a User re-accept after `LEGAL_LAST_UPDATED` changes.
2. **Consent visibility** — a thin Settings-side wrapper around the existing `submitConsent`/`withdrawConsent` actions in `src/app/actions/consent.ts`, reused as-is.
3. **Data export and account deletion** — new actions that assemble a JSON export or run a transactional deletion, reusing `releaseProtectionNumber`, `cancelSubscription`, and the Care_Link/Partner_Membership deactivation patterns already used elsewhere.
4. **Subscription self-service** — new cancel/resume/billing-portal actions on top of `src/lib/stripe.ts`, and a refactor of `cancelFamilyPlan` to schedule a Period_End cancellation instead of cancelling immediately, which also changes the existing per-Senior Caregiver dashboard control (Req 9.14).

Everything server-side re-derives the acting User and role from the session (`auth.api.getSession` + `resolveRole`), matching every existing Server Action in `src/app/actions/`. Nothing here introduces a new authentication mechanism, a new webhook, or a new Stripe product.

## Architecture

```mermaid
flowchart TD
    subgraph Browser
        SP["/settings page (RSC)"]
        Client["Client islands: accept banner, withdraw-consent dialog,\ndownload button, delete dialog, cancel/resume buttons"]
    end

    subgraph ServerActions["src/app/actions/settings-*.ts"]
        Acc["acceptance.ts\nrecordAcceptance / getMyAcceptanceStatus"]
        Exp["data-export.ts\nexportMyData"]
        Del["account-deletion.ts\ndeleteMyAccount"]
        Bil["settings-billing.ts\nlistMySubscriptions / cancelMySubscription\nresumeMySubscription / openBillingPortal"]
        Con["consent.ts (existing, reused)"]
    end

    subgraph Lib["src/lib (existing + new)"]
        Stripe["stripe.ts\n+ scheduleCancelAtPeriodEnd\n+ resumeSubscription\n+ createBillingPortalSession"]
        Screening["screening.ts: isForwardingActive"]
        Signalwire["signalwire.ts: releaseNumber"]
        Legal["legal.ts: LEGAL_LAST_UPDATED etc."]
        Redaction["log-redaction.ts"]
        Audit["audit.ts (new): recordAuditEvent"]
    end

    subgraph DB["Prisma"]
        AR["AcceptanceRecord (new)"]
        AE["AuditEvent (new)"]
        Existing["User, *Profile, Subscription,\nBillingAccount, ConsentRecord, ..."]
    end

    subgraph External
        StripeAPI["Stripe API + webhook"]
        SignalWireAPI["SignalWire API"]
    end

    SP --> Acc & Exp & Del & Bil & Con
    Client --> Acc & Exp & Del & Bil & Con
    Acc --> AR
    Exp --> Existing
    Del --> Stripe & Signalwire & Existing & AE
    Bil --> Stripe & AE
    Con --> Screening & Existing
    Stripe --> StripeAPI
    Signalwire --> SignalWireAPI
    StripeAPI -->|customer.subscription.deleted| Webhook["/api/billing/webhook (existing)"]
    Webhook --> Existing
```

### Why Server Actions, not a new API route

Every existing mutation in the app (`src/app/actions/*.ts`) is a `"use server"` Server Action called from the dashboard RSC tree, re-checking session and role on entry. Settings follows the same pattern for consistency and because it needs no public HTTP surface — the one exception is `exportMyData`, which must set `Content-Disposition` and `Cache-Control` headers (Req 6.8); Next.js Server Actions can return only data, not response headers, so the export is served by a Route Handler (`src/app/api/settings/export/route.ts`) that re-derives the session itself, calls the same `buildDataExport` function the action layer would, and streams the JSON with the required headers. This mirrors the existing split between Server Actions (`family-billing.ts`) and the one Route Handler the app already has for a response-header-sensitive job (`/api/billing/webhook`).

### Where the page lives

`src/app/settings/page.tsx` (not inside the `(dashboard)` route group, since Settings is shared by all three roles and the group's layout is caregiver/senior/partner-specific dashboard chrome). The page is a Server Component that calls a new `requireAnyRole()` helper (Req 1.2, 1.3), loads the account/acceptance/consent/billing summaries in parallel, and renders section components that each own one Requirement area. Client islands are the smallest possible boundary (one button + one dialog each), matching the `caregiver/_components/confirm-action-button.tsx` pattern.

## Components and Interfaces

### Access and layout

**`requireAnyRole()`** (`src/lib/require-role.ts`, new export alongside `requireRole`)
Mirrors `requireRole` but accepts any resolved role instead of one specific role (Req 1.1–1.3, 1.8):
```ts
export const requireAnyRole = async (): Promise<{ userId: string; role: Role }> => {
  const state = await getActualRole();
  if (state.status === "signed_out") redirect("/login?from=/settings");
  if (state.status === "no_role") redirect("/post-auth");
  // Settings does not require the verification gate: Req 1.1 does not list it,
  // and a Caregiver/Partner mid-verification should still be able to see their
  // own acceptance/consent/export/deletion controls.
  return { userId: state.userId, role: state.role };
};
```

**`src/app/settings/page.tsx`**
Server Component. Loads: account summary, acceptance status, consent status (Senior) or linked Seniors' consent (Caregiver), subscription list (Account_Holder), and the export/deletion static facts. Sets `Cache-Control: no-store` via `export const dynamic = "force-dynamic"` plus a `headers()` call, matching Req 1.6/13.8. Renders Senior text-size/contrast classes from `src/lib/dashboard/senior-theme.ts` when `role === "senior"` (Req 1.7), and the shared page width/pill/panel conventions (`PANEL`, `H2`, `MONO_LABEL`) from the caregiver dashboard recipe otherwise, since Settings is an operational surface, not the calm Senior surface, except that a Senior's `/settings` nests inside the same text-size/contrast wrapper as `/senior` so their own page stays legible.

**Dashboard header link** — each of `src/app/(dashboard)/caregiver/page.tsx`, `senior/page.tsx`, `partner/page.tsx` gets a new small link next to `<SignOutButton />` (Req 1.4). A new shared `SettingsLink` component (`src/components/dashboard/settings-link.tsx`) renders `<Link href="/settings">Settings</Link>` styled as the existing outline pill, added once and imported three times.

**Acceptance banner** — a new `AcceptanceBanner` shown inside each dashboard layout (not just Settings) when `getMyAcceptanceStatus` reports no `Current_Acceptance` (Req 4.1). Implemented as a small server-rendered banner component each dashboard page includes, backed by the same `getMyAcceptanceStatus` action Settings uses, so the two call sites can never disagree.

### Legal acceptance

**Data model** — new `AcceptanceRecord` table (see Data Models). `AcceptanceRecord` rows are append-only (Req 3.3); nothing ever updates or deletes one.

**`src/lib/legal-version.ts` (new)**
```ts
/** The document set an Acceptance_Record covers. Always both today. */
export const ACCEPTANCE_DOCUMENT_SET = "terms_and_privacy";

/** True when `version` is the live Legal_Version. */
export const isCurrentLegalVersion = (version: string): boolean =>
  version === LEGAL_LAST_UPDATED;
```

**`src/app/actions/acceptance.ts` (new)**
```ts
export interface AcceptanceStatus {
  readonly legalVersion: string | null;      // most recent Acceptance_Record's version, or null
  readonly acceptedAt: Date | null;
  readonly isCurrent: boolean;                 // version === LEGAL_LAST_UPDATED
  readonly acceptedOnUsersBehalf: boolean;     // Req 4.4: made by a Caregiver for this Senior
}

export const getMyAcceptanceStatus = async (): Promise<AcceptanceStatus | null>; // null = signed out
export const acceptCurrentLegalVersion = async (): Promise<ActionResult>; // Req 3.6, 3.7, 3.8
```
`acceptCurrentLegalVersion` resolves the session user, then `upsert`s on the new `@@unique([userId, legalVersion])` constraint so double-submission for the same version creates exactly one row (Req 3.8) — this is the same idempotent-upsert pattern `consent.ts` already uses for `ConsentRecord`.

**Registration integration** — `registerAccount` (`src/app/actions/auth.ts`) gains one write inside its existing `prisma.$transaction` that creates the `CaregiverProfile`/`PartnerProfile`: an `AcceptanceRecord` row for the new user at `LEGAL_LAST_UPDATED`, with `acceptedOnBehalfByUserId: null` (Req 3.1). If that write throws, the transaction rolls back exactly like a profile-write failure does today (Req 3.9) — no new catch path is needed because it is the same transaction.

**Senior creation integration** — `createSeniorProfile` (`src/app/actions/auth.ts`) gains the same write inside its existing transaction (both the no-care-link and the care-link branches), with `acceptedOnBehalfByUserId` set to the creating Caregiver's `User.id` (Req 3.2).

### Consent (Senior)

No new action logic. Settings imports `submitConsent`/`withdrawConsent` from `src/app/actions/consent.ts` unchanged. A new thin wrapper, `src/app/actions/settings-consent.ts`, resolves the session Senior's `seniorId` server-side (mirroring `resolveSessionSeniorId` in `senior-self.ts`) and calls `withdrawConsent({ seniorId })`, so the Settings UI never passes a client-supplied `seniorId` (Req 5.4). For a Caregiver, Settings reads each linked Senior's consent status read-only through the existing `careLink` → `senior.consent` relation (Req 5.5); no write path is exposed to a Caregiver, matching the requirement that only the Senior can withdraw their own consent.

### Data export

**`src/lib/data-export.ts` (new)** — pure assembly function, testable without HTTP:
```ts
export interface DataExport {
  readonly generatedAt: string;       // ISO UTC
  readonly legalVersion: string;
  readonly profile: { name: string; emailOrUsername: string; role: Role; createdAt: string;
    emailVerified: boolean; phoneVerified: boolean };
  readonly acceptanceRecords: ReadonlyArray<{ legalVersion: string; acceptedAt: string; documentSet: string }>;
  readonly contactNumbers: ReadonlyArray<{ e164Number: string; label: string | null; isPrimary: boolean }>;
  readonly preferences?: Record<string, unknown>;
  readonly subscriptions: ReadonlyArray<{ plan: "family" | "partner"; state: SubscriptionState; stripeSubscriptionId: string }>;
  readonly senior?: {
    consent: { withdrawn: boolean; consentedAt: string } | null;
    knownContacts: ReadonlyArray<{ e164Number: string; displayName: string | null }>;
    blockedNumbers: ReadonlyArray<{ e164Number: string }>;
    callRecords: ReadonlyArray<{ startedAt: string; callerNumber: string; disposition: string;
      report: { statedPurpose: string; riskCategory: string; reasonText: string } | null;
      flaggedEvents: ReadonlyArray<{ redFlagSentence: string; riskScore: number | null }> }>;
  };
  readonly caregiver?: { linkedSeniorNames: readonly string[] };
}

export const buildDataExport = async (userId: string, role: Role): Promise<DataExport>;
```
`buildDataExport` queries only rows reachable from the given `userId`/role (Req 6.7): for a Senior it reads its own `SeniorProfile` id and queries `CallRecord` scoped to that id; for a Caregiver it reads linked Seniors' `displayName`-equivalent (there is no display name on `SeniorProfile` — the design uses `SeniorPreferences.displayName` when set, else a generic "Linked senior" label) and explicitly excludes those Seniors' `CallRecord`/`KnownContact`/`BlockedNumber` rows (Req 6.4). It never selects `Account.password`, `Session.token`, `PhoneVerification.preludeVerificationId`'s underlying code (never stored anyway), or any Stripe secret beyond `stripeCustomerId`/`stripeSubscriptionId` (Req 6.5). `CallRecord`s are already scoped to the retention window by the existing retention sweep (Req 6.3 relies on `retention.ts` already deleting expired rows, so no extra filtering is needed beyond the normal query).

**`src/app/api/settings/export/route.ts` (new)** — `GET` Route Handler:
1. Resolve session; 401 JSON if signed out.
2. Rate-limit: count `AuditEvent` rows with `action: "data_export"` for this user in the last hour; reject with 429 and a message naming the retry time past 5 (Req 6.10). This reuses the same table as the audit trail instead of adding a parallel counter, keeping one source of truth.
3. Call `buildDataExport`; on any thrown error, return a JSON error body with no partial file content (Req 6.11) — the whole response is buffered via `JSON.stringify` before being returned, so a failure mid-assembly never streams a partial body.
4. On success, create one `AuditEvent` (`data_export`), then return the JSON with `Content-Disposition: attachment; filename="mabel-data-export-<YYYY-MM-DD>.json"` and `Cache-Control: no-store` (Req 6.8, 6.9).

The filename's date is the export's own generation date, never a secret, so it is safe in headers and logs per the workspace secrets rule.

### Account deletion

**`src/app/actions/account-deletion.ts` (new)**
```ts
export interface DeletionPreview {
  readonly willOrphanSeniors: ReadonlyArray<{ seniorId: string; displayName: string }>; // Req 7.8
  readonly soleCaregiverOfOwnSeniors: ReadonlyArray<{ seniorId: string; displayName: string }>; // Req 7.16
}
export const getDeletionPreview = async (): Promise<DeletionPreview>;

export interface DeleteAccountInput {
  readonly confirmationPhrase: string;     // must equal "DELETE" (Req 7.2)
  readonly currentPassword: string;        // Recent_Auth_Check (Req 7.2)
  readonly alsoDeleteSeniorIds?: readonly string[]; // Req 7.16 opt-in
}
export type DeleteAccountResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "bad_confirmation" | "bad_auth" | "billing_failed"
      | "release_failed"; readonly message: string };
export const deleteMyAccount = async (input: DeleteAccountInput): Promise<DeleteAccountResult>;
```

Flow for `deleteMyAccount`, driven by the session role:

1. **Recent_Auth_Check** (Req 7.2, 7.3): re-verify the typed password against the session user's credential `Account` row using `auth.$context.password.verify` (the same context object `createAccountWithoutSession` in `auth.ts` already uses for `password.hash`). A wrong password or wrong confirmation phrase returns a failure before any other read.
2. **External side effects first, local data untouched on failure** (Req 7.13), extending the pattern `releaseProtectionNumber` and `cancelFamilyPlan` already use — call Stripe/SignalWire, only write to Postgres after they succeed:
   - Caregiver: for every `Subscription` on the `BillingAccount`, call `cancelSubscription` (immediate Stripe cancellation is correct here — this is account closure, not Req 9's scheduled cancellation) (Req 7.4). Stop and return `billing_failed` on the first `BillingError`.
   - Partner: same, for the one Partner `Subscription` (Req 7.5).
   - Senior: call `releaseNumber` through the existing `releaseProtectionNumber`-style flow if a `ProtectionNumber` exists (Req 7.6). Stop and return `release_failed` on a `TelephonyError`.
3. **Local deletion in one transaction** (Req 7.17):
   - Caregiver: `careLink.updateMany({ where: { caregiverId }, data: { active: false } })` (Req 7.7), optionally also delete the Seniors named in `alsoDeleteSeniorIds` using the same Senior-branch logic recursively within the transaction (Req 7.16), then delete the `User` row — `onDelete: Cascade` on `CaregiverProfile.user`, `BillingAccount.caregiver`, `CaregiverContactNumber.caregiver` and Better Auth's `Session`/`Account`/`Verification`/`VerificationSendLog`/`PhoneVerification` relations removes the rest (Req 7.11).
   - Partner: `partnerMembership.updateMany({ where: { partnerId }, data: { active: false } })` (Req 7.10), then re-gate forwarding for each formerly-enrolled Senior (their consent/subscription state is unaffected, but the Partner Subscription is gone, so `isForwardingActive` must be recomputed — reusing the same `regateForwarding` shape already duplicated in `family-billing.ts`, `consent.ts` and `billing-seats.ts`; this design extracts it once, see below), then delete the `User` row.
   - Senior: delete happens by deleting the `User` row; cascades remove `SeniorProfile`, `ConsentRecord`, `KnownContact`, `BlockedNumber`, `SeniorPreferences`, `CallSession`→`FlaggedEvent`, `CallRecord`→`CallReport`, `CareLink`, `PartnerMembership`, `Subscription` (Req 7.9). `ProtectionNumber` was already removed in step 2.
4. **Billing retention row** (Req 7.14): before the transaction's `User` delete, write one row to a new minimal `BillingRetentionRecord` table (Stripe ids, plan, amount, dates only — no name/email/phone) for each cancelled `Subscription`, inside the same transaction, so the retained record and the deletion commit together.
5. Clear the role hint cookie and the session (`auth.api.signOut`) (Req 7.11).
6. Create one `AuditEvent` (`account_deleted`, storing only the deleted `userId`) *before* commit, inside the same transaction, so a rollback also rolls back the audit row — consistent with "no partially deleted account" (Req 7.17, 7.15).
7. The caller (a client component) redirects to `/` with a query flag the landing page reads to show a confirmation toast (Req 7.12).

`getDeletionPreview` is a read-only query the Settings page calls before rendering the confirmation dialog, so the "this will orphan a Senior" and "also delete this Senior" warnings (Req 7.8, 7.16) are decided before the User commits to the irreversible action, not discovered mid-transaction.

**Extracting the forwarding re-gate.** Three files already duplicate the same six-line "read consent + subscription state, call `isForwardingActive`, write `forwardingActive`" block: `family-billing.ts`, `consent.ts`, `billing-seats.ts`, and the webhook route has its own transaction-scoped copy. This design adds one shared helper, `regateSeniorForwarding(seniorId, client?)` in `src/lib/screening.ts` (next to `isForwardingActive`, which already owns the decision logic), accepting an optional Prisma client/transaction so both top-level actions and the deletion/webhook transactions can call it. Existing call sites are switched to the shared helper as part of this feature's implementation so account deletion's Partner branch does not add a fifth copy. This is a refactor of duplicated logic the new Partner-deletion code would otherwise have to duplicate again, not a speculative change — every call site keeps its exact current behavior.

### Billing: overview, cancel, resume, portal

**`src/lib/stripe.ts` additions** (same file, same `BillingError` wrapping pattern):
```ts
export const scheduleCancelAtPeriodEnd = async (subscriptionId: string): Promise<SubscriptionRef & { periodEnd: Date }> =>
  // stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true })
  // returns current_period_end from the subscription's first item (SubscriptionItem.current_period_end)

export const resumeScheduledCancellation = async (subscriptionId: string): Promise<SubscriptionRef> =>
  // stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false })

export const createBillingPortalSession = async (stripeCustomerId: string, returnUrl: string): Promise<{ url: string }> =>
  // stripe.billingPortal.sessions.create({ customer: stripeCustomerId, return_url: returnUrl })
```
Per the installed Stripe SDK's own type declarations (`node_modules/stripe/types/SubscriptionsResource.d.ts`, `cancel_at_period_end`; `node_modules/stripe/types/SubscriptionItems.d.ts`, `current_period_end` lives on each subscription item, not the subscription root, in this API version), `scheduleCancelAtPeriodEnd` reads `subscription.items.data[0]?.current_period_end` and converts the Unix seconds timestamp to a `Date`.

**Data model change** — `Subscription` gains `cancelAtPeriodEnd: Boolean @default(false)` and `periodEndAt: DateTime?`, both written only by the webhook reconciler and by the two new Stripe wrapper calls' callers, mirroring how `state` is written today (see Data Models).

**`src/app/actions/settings-billing.ts` (new)**
```ts
export interface SubscriptionSettingsSummary {
  readonly subscriptionId: string;           // local Subscription.id
  readonly plan: "family" | "partner";
  readonly monthlyPriceCents: number | null;
  readonly state: SubscriptionState;
  readonly cancelAtPeriodEnd: boolean;
  readonly periodEndAt: Date | null;
  readonly assignedSeniorLabel: string | null;  // display name or "Unassigned seat"
  readonly quantity: number | null;              // partner only
  readonly periodEndUnavailable: boolean;        // Req 8.8
}
export const listMySubscriptions = async (): Promise<SubscriptionSettingsSummary[]>;
export const cancelMySubscription = async (subscriptionId: string): Promise<ActionResult>;   // Req 9
export const resumeMySubscription = async (subscriptionId: string): Promise<ActionResult>;   // Req 10
export const openBillingPortal = async (): Promise<{ ok: true; url: string } | { ok: false; message: string }>; // Req 11
```

`cancelMySubscription`:
1. Looks up the local `Subscription` row by id and confirms its `BillingAccount` belongs to the session User's own Caregiver/Partner profile (Req 9.7) — ownership check, no `AuthorizationError` class needed since this is a direct row lookup, not a Care_Link traversal.
2. Returns the current status with no Stripe call when already canceled or already `cancelAtPeriodEnd` (Req 9.8, 9.9 — this makes a second submission a safe no-op without a second Stripe write).
3. Calls `scheduleCancelAtPeriodEnd`; on success, writes `cancelAtPeriodEnd: true, periodEndAt` onto the local row — this is a display-only optimistic update of fields the webhook will also set; `state` itself is left untouched until the webhook's `customer.subscription.deleted` event, per Req 9.4's explicit instruction not to change local *state* before the webhook (`cancelAtPeriodEnd`/`periodEndAt` are new fields the UI needs immediately to show "Ends on", so writing them does not violate "SHALL NOT change the local subscription state").
4. On `BillingError`, leaves the row unchanged and returns `billing_failed` (Req 9.6).
5. On success, creates an `AuditEvent` (`subscription_cancel_scheduled`) and sends a confirmation email via `sendEmail` (`src/lib/email.ts`) to the Account_Holder's `User.email` with the `periodEndAt` date (Req 9.12, 9.13). A `sendEmail` failure is logged (`logError`) but does not fail the action — matching the existing "best effort" email pattern in `registerAccount`.

The existing `cancelFamilyPlan` in `family-billing.ts` is refactored to delegate to the same `scheduleCancelAtPeriodEnd` path instead of calling `cancelSubscription` (immediate cancel), so the Caregiver dashboard's per-Senior control and the new Settings control behave identically (Req 9.14). `cancelSubscription` (immediate) remains used only by account deletion, where immediate cancellation is correct because the account and its forwarding are being removed anyway.

`resumeMySubscription` mirrors `cancelMySubscription`'s ownership check, calls `resumeScheduledCancellation`, and on success clears `cancelAtPeriodEnd`/`periodEndAt` locally (Req 10.2, 10.3). Already-canceled subscriptions are rejected with a message pointing at the dashboard's add-protection flow (Req 10.5).

`listMySubscriptions` reads the owning Caregiver's/Partner's `BillingAccount.subscriptions`, each with its assigned Senior's `SeniorPreferences.displayName` (falling back to "Unassigned seat" / "Linked senior"), and best-effort re-reads `current_period_end` from Stripe for subscriptions in `active`/`past_due`/`trial`; a Stripe read failure sets `periodEndUnavailable: true` and the UI falls back to the locally stored state (Req 8.8).

### Error handling and audit plumbing

**`src/lib/audit.ts` (new)**
```ts
export type AuditAction =
  | "acceptance_recorded" | "consent_withdrawn" | "data_export"
  | "subscription_cancel_scheduled" | "subscription_cancel_cleared" | "account_deleted";

export const recordAuditEvent = async (
  userId: string,
  action: AuditAction,
  client: PrismaClientOrTx = prisma,
): Promise<void>;
```
Every Settings mutation that Req 13.4 lists calls this. It never receives a phone number, email, or Stripe secret as an argument — only `userId` (itself not a secret per the workspace rule) and the fixed `action` enum — so there is nothing to redact at the call site, and the table stores no free-text field a future change could accidentally fill with sensitive data.

**Origin check (Req 13.7)** — Next.js Server Actions already enforce a same-origin check on the `Origin` header for POST requests by default (see `node_modules/next/dist/docs/01-app/02-guides/server-actions.md`'s security notes and the `serverActions.allowedOrigins` config doc); no custom check is added unless that default is found to be disabled in `next.config.ts` (it is not configured there today, so the default applies).

**Generic failure message (Req 13.2)** — every new action wraps its Prisma/Stripe/SignalWire calls in a `try/catch` that returns the existing `GENERIC_FAILURE_MESSAGE` string (lifted into a new small shared export rather than copy-pasted, `src/lib/action-messages.ts`) on anything unexpected, mirroring `auth.ts`'s `GENERIC_FAILURE_MESSAGE` constant, and never forwards `error.message` from Prisma or Stripe directly — `BillingError`'s own typed `message` is the one exception already designed to be user-safe (it never embeds a Stripe error body verbatim; see `stripe.ts`'s `callStripe`).

**Pending/disabled UI (Req 13.5, 13.6)** — every Settings mutation button reuses `useDashboardAction` (`caregiver/_components/use-dashboard-action.ts`) and `ActionError`, exactly as the Caregiver dashboard already does, so "disable while pending" and "show the failure next to the control" are inherited for free rather than reimplemented.

## Data Models

```mermaid
erDiagram
    User ||--o{ AcceptanceRecord : "accepted"
    User ||--o{ AuditEvent : "acted"
    User ||--o{ AcceptanceRecord : "accepted_on_behalf_of (nullable FK)"
    BillingAccount ||--o{ BillingRetentionRecord : "retains"
    Subscription }o--|| BillingAccount : "owned by"

    AcceptanceRecord {
      string id
      string userId
      string legalVersion
      string documentSet
      datetime acceptedAt
      string acceptedOnBehalfByUserId "nullable"
      datetime createdAt
    }
    AuditEvent {
      string id
      string userId
      string action
      datetime occurredAt
    }
    BillingRetentionRecord {
      string id
      string billingAccountId
      string stripeSubscriptionId
      string plan
      int amountCentsSnapshot "nullable"
      datetime subscriptionStartedAt "nullable"
      datetime retainedAt
    }
```

### Schema additions (`prisma/schema.prisma`)

```prisma
// One row per acceptance of a Legal_Version. Append-only: a new Legal_Version
// produces a new row rather than updating an old one (Req 3.3, 4.3).
model AcceptanceRecord {
  id                        String    @id @default(cuid())
  userId                    String
  user                      User      @relation("AcceptanceRecords", fields: [userId], references: [id], onDelete: Cascade)
  legalVersion               String   // LEGAL_LAST_UPDATED value at acceptance time
  documentSet                String   @default("terms_and_privacy")
  acceptedAt                 DateTime
  // Set when a Caregiver accepted on a Senior's behalf at Senior creation (Req 3.2, 4.4).
  acceptedOnBehalfByUserId   String?
  acceptedOnBehalfBy         User?    @relation("AcceptanceRecordsOnBehalf", fields: [acceptedOnBehalfByUserId], references: [id], onDelete: SetNull)
  createdAt                  DateTime @default(now())

  @@unique([userId, legalVersion])
  @@index([userId, acceptedAt(sort: Desc)])
  @@map("acceptance_record")
}

// A sensitive settings action, scoped to the acting user, no secrets (Req 13.4).
model AuditEvent {
  id         String   @id @default(cuid())
  userId     String
  action     String   // AuditAction values
  occurredAt DateTime @default(now())

  @@index([userId, action, occurredAt])
  @@map("audit_event")
}

// Billing history kept after Account_Deletion for tax/accounting law (Req 7.14).
// No name, email or phone number is ever stored here.
model BillingRetentionRecord {
  id                     String   @id @default(cuid())
  stripeCustomerId       String
  stripeSubscriptionId   String
  plan                   String   // "family" | "partner"
  amountCentsSnapshot    Int?
  subscriptionStartedAt  DateTime?
  retainedAt             DateTime @default(now())

  @@map("billing_retention_record")
}
```

`User` gains the two inverse relations (`acceptanceRecords AcceptanceRecord[] @relation("AcceptanceRecords")`, `acceptanceRecordsAcceptedOnBehalf AcceptanceRecord[] @relation("AcceptanceRecordsOnBehalf")`) and `auditEvents AuditEvent[]`.

`Subscription` gains:
```prisma
cancelAtPeriodEnd Boolean   @default(false)
periodEndAt       DateTime?
```
both nullable/defaulted so the migration needs no backfill logic — every existing row is simply "not scheduled to cancel."

`BillingRetentionRecord` deliberately has no foreign key to `BillingAccount`/`User`: once the owning account is deleted, the row must still exist and must never be joinable back to a name/email, which a cascading FK would risk if ever queried carelessly. It is a flat, standalone audit-style table, consistent with the Requirement 7.14 statement that it holds "Stripe ids, plan, amounts and dates" only.

A Prisma migration will be generated for these additions; per workspace rules the user is told to restart `npm run dev` after `prisma generate` runs, since this feature's implementation phase will run it.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Re-submitting acceptance for the same version is idempotent

*For any* User and Legal_Version, calling the accept action twice in a row for that version leaves exactly one Acceptance_Record for that (User, Legal_Version) pair.

**Validates: Requirements 3.8**

### Property 2: Acceptance records are append-only across version changes

*For any* User with an existing Acceptance_Record for version V1, accepting a later version V2 ≠ V1 adds a new Acceptance_Record and leaves the V1 record's fields unchanged.

**Validates: Requirements 3.3, 4.3**

### Property 3: Current-acceptance detection matches the live Legal_Version exactly

*For any* set of Acceptance_Records for a User and any current Legal_Version string, the "has a Current_Acceptance" check SHALL be true if and only if some record's `legalVersion` equals the current Legal_Version exactly (no earlier or later version counts as current).

**Validates: Requirements 3.6, 4.1, 4.3**

### Property 4: Consent withdrawal always deactivates forwarding

*For any* Senior whose forwarding gate was active (valid consent AND active subscription), withdrawing that Senior's consent SHALL make `isForwardingActive` evaluate to false for that Senior afterward, regardless of subscription state.

**Validates: Requirements 5.2, 5.3**

### Property 5: Withdrawal is rejected without a Consent_Record and changes nothing

*For any* Senior with no Consent_Record, requesting withdrawal SHALL return a failure result and SHALL leave the Senior's `forwardingActive` and all other data unchanged.

**Validates: Requirements 5.6**

### Property 6: Data export never includes excluded fields

*For any* User and the Data_Export built for them, the serialized JSON SHALL contain no password hash, session token, verification code, Stripe secret key, or provider API credential field, under any key name.

**Validates: Requirements 6.5**

### Property 7: Data export scope matches the requesting User exactly

*For any* Caregiver's Data_Export, every Call_Record, KnownContact and BlockedNumber identifier present in the export SHALL belong to a Senior other than the Caregiver — i.e. none of the Caregiver's own linked Seniors' call data appears. *For any* Senior's Data_Export, every included record SHALL belong to that Senior's own SeniorProfile id and no other.

**Validates: Requirements 6.4, 6.7**

### Property 8: Data export round-trips through JSON

*For all* valid Data_Export objects produced by `buildDataExport`, serializing to JSON, parsing, and serializing again SHALL produce a byte-identical JSON string to the first serialization (round-trip property).

**Validates: Requirements 6.12**

### Property 9: A failed account deletion leaves the account fully intact

*For any* User and any point of injected failure (Stripe cancellation fails, SignalWire release fails, or the local transaction fails), the User row, all profile rows, and all related data SHALL be present and unchanged after the failed deletion attempt, and no `AuditEvent` of type `account_deleted` SHALL exist for that User.

**Validates: Requirements 7.13, 7.17**

### Property 10: Successful Caregiver deletion preserves linked Seniors' own data

*For any* Caregiver with at least one linked Senior not also marked for deletion, after the Caregiver's Account_Deletion completes, that Senior's `User`, `SeniorProfile`, `ConsentRecord`, and `CallRecord` rows SHALL all still exist, and the Care_Link between them SHALL be inactive.

**Validates: Requirements 7.7**

### Property 11: Cancellation scheduling is idempotent per subscription

*For any* Subscription not already canceled or already scheduled to cancel, submitting a Cancellation_Request twice in sequence SHALL result in the Subscription having `cancelAtPeriodEnd = true` with exactly one Stripe API cancellation-scheduling call made (the second call is a no-op that makes no Stripe request).

**Validates: Requirements 9.9**

### Property 12: Cancellation ownership is enforced

*For any* two distinct Account_Holders A and B where Subscription S belongs to B's Billing_Account, A's Cancellation_Request for S SHALL be rejected with a not-authorized result and SHALL make no Stripe API call and no change to S.

**Validates: Requirements 9.7**

### Property 13: Cancel-then-resume returns a subscription to its prior renewal state

*For any* active Subscription with no scheduled cancellation, scheduling a cancellation and then immediately resuming it SHALL result in `cancelAtPeriodEnd = false` and the Subscription displaying a renewal date rather than an "Ends on" date (round-trip property).

**Validates: Requirements 10.3**

### Property 14: A Stripe failure during cancel or resume leaves the subscription state unchanged

*For any* Subscription and a Cancellation_Request or resume request that fails at the Stripe call, the Subscription's `state`, `cancelAtPeriodEnd` and `periodEndAt` fields SHALL be byte-for-byte identical to their values before the request.

**Validates: Requirements 9.6, 10.4**

## Error Handling

- **Validation failures** (bad confirmation phrase, bad password, missing fields) return a typed `{ ok: false, code, message }` before any read-for-write, matching the existing `ActionResult`/`ActionFailure` shapes already used throughout `src/app/actions/`. No new error-result shape is introduced; new actions reuse or closely mirror the existing discriminated unions (`family-billing.ts`'s `ActionResult`, `consent.ts`'s `ActionFailure`).
- **External failures** (`BillingError` from Stripe, `TelephonyError` from SignalWire) are caught at the action boundary and converted to the typed failure codes listed in each action's interface above; the underlying `error.message`/`cause` is never returned to the client, only logged via `logError`, which already redacts configured secret env values.
- **Unexpected failures** (Prisma throws, a bug) are caught by a final `catch` in every new action and converted to the shared generic message, never re-thrown past `"use server"`, matching Req 13.2.
- **Transactional integrity**: account deletion and the Caregiver-deletes-Senior path run inside a single `prisma.$transaction`; any thrown error inside aborts the whole transaction, so there is never a partially deleted account (Req 7.17). The `AuditEvent` for `account_deleted` is written inside that same transaction so a rollback also removes the stray audit row — it only durably exists once the deletion durably exists.
- **Webhook interaction**: `cancelMySubscription`/`resumeMySubscription` write only the new optimistic display fields (`cancelAtPeriodEnd`, `periodEndAt`) locally; the authoritative `state` transition to `canceled` still comes exclusively from `/api/billing/webhook`'s existing `customer.subscription.deleted` handling, so Settings introduces no second writer of `Subscription.state` and cannot race the webhook's reconciliation.
- **Rate limiting**: the export route's 429 response includes a human-readable retry time computed from the oldest of the last 5 `data_export` `AuditEvent` rows plus one hour, not a raw Prisma error.

## Testing Strategy

**Unit tests** cover the specific examples, edge cases and integration points that are not well suited to randomized input:

- `requireAnyRole` for each of signed-out → `/login?from=/settings`, no-role → `/post-auth`, each valid role → passthrough.
- `acceptCurrentLegalVersion` / `getMyAcceptanceStatus` example cases: no record, current record, stale record, on-behalf-of record display.
- `registerAccount` / `createSeniorProfile`: an `AcceptanceRecord` is created alongside the profile in the same transaction; a forced failure of the Acceptance_Record write rolls back the whole transaction (reusing the existing rollback test pattern in `auth.register-account.test.ts`).
- `deleteMyAccount` example cases for each role (Caregiver with 0/1/N Seniors, Partner with members, Senior), the wrong-password case, the wrong-phrase case, and the `alsoDeleteSeniorIds` opt-in path.
- `getDeletionPreview` example cases: no orphan risk, one orphaned Senior, one sole-owned Senior.
- `/api/settings/export` Route Handler: headers present and correct (`Content-Disposition`, `Cache-Control`), 401 when signed out, 429 after 5 exports in an hour, generic 500 body (no partial JSON) on a forced `buildDataExport` throw.
- `cancelMySubscription` / `resumeMySubscription` example cases: happy path, not-owner, already-canceled, already-scheduled, Stripe failure.
- `openBillingPortal`: happy path and "Stripe session creation fails" path.
- Settings page RSC rendering: Senior sees no Billing section (Req 8.6); Caregiver/Partner section visibility; 375px layout smoke test (existing Vitest + jsdom pattern used by other `page.test.tsx` files, not a full visual regression tool, since none is wired into this repo today).

**Property-based tests** (fast-check, already a dev dependency, used throughout `src/lib/*.property.test.ts` and `src/app/actions/*.property.test.ts`) implement the 14 Correctness Properties above, each as a single property test with a minimum of 100 runs, tagged with a comment in the format:

`// Feature: user-settings-privacy-subscription, Property N: <property text>`

Properties 4, 5, 9, 10, 12, 14 drive their Prisma layer through an in-memory fake or a test database transaction rolled back after each run — the same approach `auth.preservation.property.test.ts` and `provisioning.concurrency.property.test.ts` already use for actions that must not leave side effects between generated cases. Properties 6, 7, 8 operate purely on `DataExport` objects generated by a `fast-check` arbitrary built from the `DataExport` interface, so they need no database at all and can run as pure data-transformation tests, consistent with how `screening-forwarding.property.test.ts` tests `isForwardingActive` in isolation. Properties 1, 2, 3, 11, 13 exercise the acceptance/billing action functions directly against generated `(userId, legalVersion)` or `(subscriptionId, requestSequence)` inputs with the Stripe wrapper mocked (the existing `stripe.test.ts` pattern of injecting a fake `Stripe` client), so no real network call is made during the property run.

Minimum 100 iterations per property test is configured via `fc.assert(fc.property(...), { numRuns: 100 })`, matching the convention already set by the existing property test suite in this repository.
