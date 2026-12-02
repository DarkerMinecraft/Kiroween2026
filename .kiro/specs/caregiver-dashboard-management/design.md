# Design Document

## Overview

This feature turns the Caregiver_Dashboard from a read-only view into the single place a Caregiver sets up and manages protection for a Senior, and redesigns the Senior_Dashboard around large-text, customizable preferences. It is almost entirely a wiring and UI layer over Server Actions and libraries that already exist (`createSeniorProfile`, `provisionProtectionNumber`/`releaseProtectionNumber`, `submitConsent`/`withdrawConsent`, `subscribeFamilyPlan`/`cancelFamilyPlan`, `isForwardingActive`, `normalizeToE164`, `assertCareLink`). The new work is:

1. A `CaregiverContactNumber` model and its Server Actions (save, set-primary, remove), enforced at 1–5 per Caregiver with at most one primary.
2. An `Escalation_Target` resolver that extends the existing Alert_Call target lookup (`src/lib/listener-tools.ts`) to fall back to a Caregiver_Contact_Number when the Senior has no Primary_Family_Contact.
3. New Caregiver_Dashboard Server Actions and client controls: add-senior, save-personal-number, provision/release controls, test-call/test-alert, Setup_Checklist wiring, and Caregiver_Contact_Number management.
4. A `SeniorPreferences` model and its Server Action, plus a redesigned Senior_Dashboard that reads and renders it.
5. A `Stripe_Setup_Script` (`scripts/stripe-setup.ts`) that creates the two Stripe products/prices and writes their ids into `.env`, `.env.production`, and the documentation-only `.env.example`, through a small reusable Env_File update module.

The design keeps every new piece of business logic in pure, testable functions (escalation resolution, checklist derivation, status-badge derivation, Env_File text updates) with thin Server Action and React Server Component wrappers around them, matching the existing codebase's pattern of pushing side effects to the edges (`src/lib/screening.ts`, `src/lib/phone.ts`, `src/lib/dashboard/*`).

No code here reads `.env` or `.env.production` directly — the design and its tests only reference variable *names*, drawn from `.env.example`, and the setup script writes values without ever logging them (workspace secrets rule).

## Architecture

```mermaid
flowchart TD
    subgraph CaregiverDashboard["/caregiver (RSC)"]
        AddSeniorForm[Add senior form]
        ChecklistUI[Setup checklist]
        ProtectionUI[Protection number controls]
        ContactNumbersUI[Caregiver contact numbers]
    end

    subgraph SeniorDashboard["/senior (RSC)"]
        StatusCard[Protection status card]
        PrefsUI[Preferences controls]
    end

    AddSeniorForm -->|createSeniorProfile| CareLinksAction[care-links.ts]
    AddSeniorForm -->|savePersonalNumber| PersonalNumberAction[personal-number.ts *new*]
    ProtectionUI -->|provisionProtectionNumber / releaseProtectionNumber| ProvisioningAction[provisioning.ts]
    ProtectionUI -->|sendTestCall| TestCallAction[test-call.ts *new*]
    ChecklistUI -->|submitConsent / withdrawConsent| ConsentAction[consent.ts]
    ChecklistUI -->|subscribeFamilyPlan / cancelFamilyPlan| BillingAction[family-billing.ts]
    ContactNumbersUI -->|save/setPrimary/remove| ContactNumberAction[caregiver-contact-numbers.ts *new*]
    PrefsUI -->|saveSeniorPreferences| PrefsAction[senior-preferences.ts *new*]

    PersonalNumberAction --> Prisma[(Prisma / Postgres)]
    CareLinksAction --> Prisma
    ProvisioningAction --> Prisma
    ProvisioningAction --> SignalWire[[SignalWire]]
    ConsentAction --> Prisma
    BillingAction --> Prisma
    BillingAction --> Stripe[[Stripe]]
    ContactNumberAction --> Prisma
    PrefsAction --> Prisma
    TestCallAction --> SignalWire

    ListenerTools[listener-tools.ts: placeAlertCall] -->|resolveEscalationTarget| EscalationLib[escalation.ts *new*]
    EscalationLib --> Prisma

    StripeSetupScript[scripts/stripe-setup.ts *new*] --> Stripe
    StripeSetupScript --> EnvFileLib[env-file.ts *new*]
    EnvFileLib --> EnvFiles[(.env / .env.production / .env.example)]
```

All new Server Actions follow the existing pattern exactly: `"use server"` modules under `src/app/actions/`, each resolving the acting Caregiver/Senior from the session-supplied id (never a client-supplied identity), calling `assertCareLink` first, validating inputs, and returning a discriminated `ActionResult` union. No new API routes are introduced; the test-call and test-alert controls call Server Actions that in turn call the existing `src/lib/signalwire.ts` wrapper, the same way `provisioning.ts` does.

## Components and Interfaces

### New Server Actions

**`src/app/actions/personal-number.ts`**
```ts
export interface SavePersonalNumberInput {
  readonly caregiverUserId: string;
  readonly seniorId: string;
  readonly personalNumber: string;
}
export const savePersonalNumber = async (
  input: SavePersonalNumberInput,
): Promise<ActionResult>; // ok | { code: "unauthorized" | "invalid_personal_number" }
```
Normalizes with `normalizeToE164` using `defaultRegion()` (same helper pattern as `provisioning.ts`), then in one `$transaction` updates `SeniorProfile.personalNumber` and, when an active `ProtectionNumber` row exists, its `personalNumber` column too (Req 2.3).

**`src/app/actions/caregiver-contact-numbers.ts`**
```ts
export interface SaveContactNumberInput {
  readonly caregiverUserId: string;
  readonly phoneNumber: string;
  readonly label?: string;
}
export const saveCaregiverContactNumber = async (input: SaveContactNumberInput): Promise<ActionResult<{ id: string }>>;
export const setPrimaryCaregiverContactNumber = async (input: { caregiverUserId: string; contactNumberId: string }): Promise<ActionResult>;
export const removeCaregiverContactNumber = async (input: { caregiverUserId: string; contactNumberId: string }): Promise<ActionResult>;
export const listCaregiverContactNumbers = async (caregiverUserId: string): Promise<readonly CaregiverContactNumberView[]>;
```
`saveCaregiverContactNumber` normalizes to E.164, truncates/rejects a label over 50 characters, rejects a 6th number (count check inside the same transaction as the insert, same pattern as the Care_Link cap in `care-links.ts`), and rejects a duplicate via the model's unique constraint. `setPrimaryCaregiverContactNumber` and `removeCaregiverContactNumber` scope every row lookup to `caregiverId` resolved from the session id (Req 6.13) and run their "clear others" / "promote oldest remaining" logic inside a `$transaction`.

**`src/lib/escalation.ts`** (pure resolver + one DB-reading wrapper, mirroring the `provisioning.ts` / `signalwire.ts` split)
```ts
export interface EscalationCandidate {
  readonly careLinkCreatedAt: Date;
  readonly primaryContactNumber: string | null; // E.164, or null if caregiver has none marked primary
}
export const resolveEscalationTarget = (
  primaryFamilyContact: string | null, // E.164, or null
  candidates: readonly EscalationCandidate[], // actively linked caregivers only
): string | null; // pure function, Properties 10-11

export const loadEscalationTarget = async (seniorId: string): Promise<string | null>; // DB-reading wrapper used by placeAlertCall and the dashboard display
```
`placeAlertCall` in `src/lib/listener-tools.ts` is updated to call `loadEscalationTarget` instead of its current direct `knownContact.findFirst`, so Requirement 7's fallback applies to the existing Alert_Call path without duplicating the precedence rule.

**`src/app/actions/test-call.ts`** and **`src/app/actions/test-alert.ts`**: each asserts the care-link, re-derives `isForwardingActive` (test-call only, Req 4.5) or `resolveEscalationTarget` (test-alert, Req 7.4/7.6), enforces the 60-second-per-Senior cooldown with the existing `isWithinCooldown` predicate from `src/lib/cooldown.ts` backed by a new `lastTestCallAt` / `lastTestAlertAt` column on `SeniorProfile`, and calls `dialCall` from `src/lib/signalwire.ts` with a short SWML test-message document (new `buildTestCallSwml` / `buildTestAlertSwml` builders in `src/lib/swml.ts`, following the existing builder pattern).

**`src/app/actions/senior-preferences.ts`**
```ts
export interface SavePreferencesInput {
  readonly seniorUserId: string;
  readonly textSize?: "normal" | "large" | "extra_large";
  readonly contrastMode?: "standard" | "high";
  readonly displayName?: string; // <= 50 chars
  readonly showKnownContacts?: boolean;
  readonly showRecentCalls?: boolean;
}
export const saveSeniorPreferences = async (input: SavePreferencesInput): Promise<ActionResult>;
```
Scoped strictly to the SeniorProfile resolved from `seniorUserId` (never a client-supplied profile id), matching `loadSeniorDashboard`'s existing self-scoping pattern (Req 10.9).

### Pure derivation modules (new, unit + property tested)

- **`src/lib/dashboard/setup-checklist.ts`** — `deriveSetupChecklist(senior): ChecklistStep[]`, each step's `"done" | "to_do"` from one predicate over already-loaded fields (personal number present, protection active, consent valid, subscription active, a caregiver contact number exists).
- **`src/lib/dashboard/forwarding-conditions.ts`** — `deriveUnmetConditions(hasValidConsent, subscriptionState): UnmetCondition[]`, the exact inverse of the clauses inside `isForwardingActive`.
- **`src/lib/dashboard/senior-status.ts`** — `deriveSeniorStatus(input): "protected" | "needs_attention" | "setup_incomplete"`, precedence: `needs_attention` (provisioning failed or subscription past_due) is checked first per Req 8.2's literal ordering, then `protected` (forwarding active), else `setup_incomplete`.
- **`src/lib/env-file.ts`** — `applyEnvUpdates(content: string, updates: Record<string, string>): string`, pure text transform: replaces an existing `KEY=` line's value in place, preserving every other line and ordering, and appends missing keys on new lines. `writeEnvFileAtomic(path, updates)` wraps it with a temp-file-plus-rename write and is the only place that touches disk.

### Stripe setup script

**`scripts/stripe-setup.ts`** (run via `npm run stripe:setup`, mirroring `scripts/seed-demo.ts`'s `tsx` script pattern):
1. Reads `STRIPE_SECRET_KEY` from `process.env`; exits naming the variable if absent (Req 11.7).
2. Detects live vs. test mode from the key prefix (`sk_live_` vs `sk_test_`/`sk_test`), requiring a `--live` flag for a live-mode key (Req 11.10).
3. Resolves `STRIPE_FAMILY_PRICE_CENTS` (default 1499, validated 1499–1999) and `STRIPE_PARTNER_PRICE_CENTS` (default 1299).
4. For each plan, looks up an existing price by `lookup_key` (`mabel_family_monthly` / `mabel_partner_monthly`); reuses it if found, otherwise creates the product and a recurring monthly price (per-unit for the Partner plan).
5. On any Stripe API failure, exits non-zero naming the failing step and performs no Env_File write (Req 11.8).
6. On success, calls `writeEnvFileAtomic` for `.env` when test-mode, `.env.production` when live-mode (Req 12.6), setting all four variables; skips and names a file that does not exist (Req 12.10); never touches `.env.example` with real values (it already documents the four names with empty values, Req 12.1).
7. Prints only the created/reused product ids, price ids, and amounts (Req 11.9, 12.9).

## Data Models

Prisma schema additions (new migration; `npm run dev` restart required per workspace rule):

```prisma
model CaregiverContactNumber {
  id          String           @id @default(cuid())
  caregiverId String
  caregiver   CaregiverProfile @relation(fields: [caregiverId], references: [id], onDelete: Cascade)
  e164Number  String
  label       String?          @db.VarChar(50)
  isPrimary   Boolean          @default(false)
  createdAt   DateTime         @default(now())

  @@unique([caregiverId, e164Number])
  @@index([caregiverId, isPrimary])
  @@map("caregiver_contact_number")
}

model SeniorPreferences {
  id                String        @id @default(cuid())
  seniorId          String        @unique
  senior            SeniorProfile @relation(fields: [seniorId], references: [id], onDelete: Cascade)
  textSize          String        @default("large")   // "normal" | "large" | "extra_large"
  contrastMode      String        @default("standard") // "standard" | "high"
  displayName       String?       @db.VarChar(50)
  showKnownContacts Boolean       @default(true)
  showRecentCalls   Boolean       @default(true)
  updatedAt         DateTime      @updatedAt

  @@map("senior_preferences")
}
```

On `CaregiverProfile`, add relation `contactNumbers CaregiverContactNumber[]`. On `SeniorProfile`, add relation `preferences SeniorPreferences?` plus two new columns used for the 60-second test-action cooldowns:

```prisma
  lastTestCallAt   DateTime?
  lastTestAlertAt  DateTime?
```

`personalNumber` already exists implicitly via `ProtectionNumber.personalNumber`; Requirement 2.1 ("independent of whether a Protection_Number exists") requires it to live on `SeniorProfile` directly, so add:

```prisma
  personalNumber   String?  // Req 2.1: stored independent of ProtectionNumber
```

to `SeniorProfile`, and `provisionProtectionNumber` / `savePersonalNumber` keep both copies in sync in the same transaction (the `ProtectionNumber.personalNumber` column remains the value actually used for SignalWire forwarding; `SeniorProfile.personalNumber` is read before any Protection_Number exists and whenever the dashboard needs it, e.g., `provisionProtectionNumber`'s input).

Role/status constants added to `src/lib/constants.ts` (no enums, per workspace rule):

```ts
export const TEXT_SIZES = { normal: "normal", large: "large", extraLarge: "extra_large" } as const;
export const CONTRAST_MODES = { standard: "standard", high: "high" } as const;
export const SENIOR_STATUSES = { protected: "protected", needsAttention: "needs_attention", setupIncomplete: "setup_incomplete" } as const;
```

## Correctness Properties


*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Invalid or empty Personal_Number is always rejected and nothing is stored

For any string that does not normalize to E.164 under `normalizeToE164`, submitting it as a Personal_Number (either in `createSeniorProfile`'s form path or `savePersonalNumber`) rejects with a failure naming the Personal_Number field, and the Senior's stored `personalNumber` (and, where one exists, the `ProtectionNumber.personalNumber`) is left exactly as it was before the call.

**Validates: Requirements 1.4, 2.4**

### Property 2: Saving a valid Personal_Number always stores its normalized E.164 form, and re-saving is idempotent

For any input string that does normalize successfully, saving it stores the `normalizeToE164` output exactly; saving that stored value again produces the same stored value (round-trip/idempotence over the normalize-then-store pipeline).

**Validates: Requirements 2.2**

### Property 3: Updating the Personal_Number while a Protection_Number is active keeps both copies equal

For any Senior with an active `ProtectionNumber` and any valid new Personal_Number, after `savePersonalNumber` succeeds, `SeniorProfile.personalNumber` and `ProtectionNumber.personalNumber` are equal to the newly normalized value.

**Validates: Requirements 2.3**

### Property 4: Masking never reveals more than the last 4 digits

For any phone number string, `maskPhoneNumber` applied to it never contains any of the number's digits except (at most) its last 4, regardless of the input's length or formatting.

**Validates: Requirements 2.6, 7.8**

### Property 5: A 3-digit numeric area code is the only area code accepted before any provider call

For any string supplied as an area code, `provisionProtectionNumber`'s validation accepts it and proceeds to call SignalWire if and only if the string matches exactly 3 digits; any non-matching string is rejected with no call to the SignalWire wrapper.

**Validates: Requirements 3.5**

### Property 6: The unmet Forwarding_Gate conditions listed are exactly the gate's false sub-conditions

For any combination of consent validity and Subscription state, `deriveUnmetConditions` returns the "consent" condition if and only if `hasValidConsent` is false, and the "subscription" condition if and only if `isForwardingActive` would be false due to the subscription clause; the set is empty exactly when `isForwardingActive` is true.

**Validates: Requirements 4.2**

### Property 7: At most one test action succeeds within any 60-second window, per Senior, per action kind

For any sequence of "send test call" or "send test alert" attempts for the same Senior with arbitrary timestamps, an attempt succeeds if and only if no earlier attempt of the same kind for that Senior occurred strictly less than 60 seconds before it; this holds independently for test-call and test-alert cooldowns.

**Validates: Requirements 4.6, 7.7**

### Property 8: The Setup_Checklist's Done/To-do marking always matches its defining predicate

For any combination of Personal_Number presence, Protection_Number provisioning state, consent validity, Subscription state, and Caregiver_Contact_Number presence, each of the five `deriveSetupChecklist` steps reports "Done" if and only if its specific underlying condition holds, independent of the other four steps' states.

**Validates: Requirements 5.1**

### Property 9: A Caregiver never ends up with more than 5 Caregiver_Contact_Numbers or more than one primary

For any sequence of save, set-primary, and remove operations applied to one Caregiver's Caregiver_Contact_Numbers, after every operation in the sequence the Caregiver has at most 5 numbers stored and at most one of them marked primary.

**Validates: Requirements 6.2, 6.8**

### Property 10: Setting a number primary always clears every other number's primary flag for that Caregiver

For any set of a Caregiver's existing Caregiver_Contact_Numbers and any choice of one to mark primary, after the operation exactly that one number is primary and every other number belonging to the same Caregiver is not.

**Validates: Requirements 6.8**

### Property 11: Removing the primary number promotes the oldest remaining number, when one remains

For any sequence of saved Caregiver_Contact_Numbers with one marked primary, removing the primary number leaves the oldest-by-`createdAt` remaining number (if any remain) marked primary, and leaves every other remaining number not primary.

**Validates: Requirements 6.9**

### Property 12: A Caregiver with no Caregiver_Contact_Number can never subscribe or record consent

For any Caregiver with zero stored Caregiver_Contact_Numbers and any Senior they are actively linked to, calling `subscribeFamilyPlan` or `submitConsent` for that Senior always rejects with the code `caregiver_number_required`, regardless of the Senior's other state, and leaves the Senior's consent and subscription state unchanged.

**Validates: Requirements 6.11**

### Property 13: The resolved Escalation_Target follows the defined precedence exactly

For any Senior with or without a Primary_Family_Contact, and any set of actively-linked Caregivers each with zero or one primary Caregiver_Contact_Number and a distinct `Care_Link.createdAt`, `resolveEscalationTarget` returns the Primary_Family_Contact when one exists; otherwise it returns the primary Caregiver_Contact_Number of the actively-linked Caregiver whose Care_Link was created earliest among those that have one; otherwise it returns `null`.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4**

### Property 14: The computed Senior status badge matches its precedence rule exactly

For any combination of `forwardingActive`, Protection_Number provisioning state, and Subscription state, `deriveSeniorStatus` returns `needs_attention` whenever the Protection_Number is `failed` or the Subscription is `past_due`, else `protected` whenever `forwardingActive` is true, else `setup_incomplete` — and never any other value for any input combination.

**Validates: Requirements 8.1, 8.2**

### Property 15: Every new Server Action rejects any Senior with no active Care_Link to the acting Caregiver, with no write

For any of the new Server Actions that take a `seniorId` (`savePersonalNumber`, test-call, test-alert) and any Senior for whom the acting Caregiver's `Care_Link` is absent or inactive, the action returns an unauthorized failure and the Senior's underlying data (personal number, test-call/test-alert timestamps) is unchanged from before the call.

**Validates: Requirements 9.1, 9.2, 9.3**

### Property 16: An out-of-range Senior_Preferences value is always rejected and the stored value is unchanged

For any attempted `textSize` value outside `{normal, large, extra_large}` or `contrastMode` value outside `{standard, high}`, `saveSeniorPreferences` rejects the change and the previously stored value for that field is unchanged; for any value inside the allowed set, the change is accepted and the stored value equals exactly what was submitted.

**Validates: Requirements 10.4, 10.10**

### Property 17: Saving one Senior's preferences never changes another Senior's stored preferences

For any two distinct Seniors and any preferences payload saved for the first, the second Senior's stored `SeniorPreferences` row (or its absence) is unchanged by that save.

**Validates: Requirements 10.9**

### Property 18: Env_File updates round-trip

For any existing Env_File text content (a sequence of `KEY=value` lines, comments, and blank lines) and any set of key/value updates, parsing the result of `applyEnvUpdates` returns every untouched key with its original value and every updated key with its new value.

**Validates: Requirements 12.7**

### Property 19: Env_File updates are idempotent

For any Env_File text content and any set of key/value updates, applying `applyEnvUpdates` twice in sequence with the same updates produces the same text as applying it once.

**Validates: Requirements 12.8**

## Error Handling

- Every new Server Action returns the same discriminated `ActionResult` shape already used by `provisioning.ts` / `family-billing.ts` / `care-links.ts`: `{ ok: true, data? }` or `{ ok: false, code, message }`, never throwing for an expected validation/authorization/provider failure. Unexpected errors (a Prisma connection failure, a programming error) propagate and are caught by the existing `error.tsx` boundaries on `/caregiver` and `/senior`.
- `assertCareLink` is called first in every action that takes a `seniorId`, before any read of Senior data, matching the existing actions' order (Req 9.2, 9.3). A thrown `AuthorizationError` is caught immediately and mapped to a typed `unauthorized`/`not_authorized` result; no other error type is swallowed.
- Provider failures (SignalWire for provisioning/test-call/test-alert, Stripe for subscribe/cancel) are caught as `TelephonyError` / `BillingError` exactly as the existing actions do, surfaced as a typed failure, with no partial local write — the existing `provisionProtectionNumber` failure-path pattern (store `failed` state with no Personal_Number) is reused unchanged for provisioning, and the new test-call/test-alert actions perform no persistent write at all on a provider failure beyond having already passed the cooldown check (the cooldown timestamp is written only after the provider call returns successfully, so a failed test action does not consume the cooldown window for a subsequent retry).
- `saveCaregiverContactNumber`, `setPrimaryCaregiverContactNumber`, and `removeCaregiverContactNumber` run their invariant-affecting steps (duplicate check, cap check, primary-clearing, primary-promotion) inside a single `$transaction`, so a mid-sequence failure leaves the prior state intact, matching the `care-links.ts` cap-enforcement pattern.
- The `Stripe_Setup_Script` treats every Stripe API failure as fatal to that run: it exits non-zero, names the failing step on stderr, and writes to no Env_File (Req 11.8). `writeEnvFileAtomic` writes to a temp file in the same directory and renames it over the target, so a crash mid-write never leaves a half-written Env_File (Req 12.5).
- The Senior_Dashboard's `error.tsx` boundary (existing) continues to be the only failure path for `loadSeniorDashboard`-style loaders; the redesigned page adds a preferences loader that defaults to `{ textSize: "large", contrastMode: "standard", showKnownContacts: true, showRecentCalls: true }` when no `SeniorPreferences` row exists, so a missing row is normal state, not an error (Req 10.11).

## Testing Strategy

**Property-based tests** (fast-check, ≥100 iterations each, tagged `Feature: caregiver-dashboard-management, Property N: <text>`), one `*.property.test.ts` file per concern, following the existing `src/lib/phone.property.test.ts` / `src/lib/screening.property.test.ts` style:

- `src/app/actions/personal-number.property.test.ts` — Properties 1–3 (mocked Prisma).
- `src/lib/dashboard/mask-phone.property.test.ts` — Property 4.
- `src/app/actions/provisioning.property.test.ts` (extend existing) — Property 5.
- `src/lib/dashboard/forwarding-conditions.property.test.ts` — Property 6.
- `src/lib/cooldown.property.test.ts` (extend) or a new `test-cooldown.property.test.ts` — Property 7.
- `src/lib/dashboard/setup-checklist.property.test.ts` — Property 8.
- `src/app/actions/caregiver-contact-numbers.property.test.ts` — Properties 9, 10, 11, 12 (mocked Prisma modeling the unique/cap constraints in-memory).
- `src/lib/escalation.property.test.ts` — Property 13.
- `src/lib/dashboard/senior-status.property.test.ts` — Property 14.
- `src/app/actions/authorization.property.test.ts` — Property 15, parameterized over the three new seniorId-scoped actions.
- `src/app/actions/senior-preferences.property.test.ts` — Properties 16, 17.
- `src/lib/env-file.property.test.ts` — Properties 18, 19, using only fake `FAKE_KEY=fake_value` style content (Req 13.4, 13.7).

**Unit/example tests** (Vitest, mirroring existing `*.test.ts` files):

- One success-path + one care-link-failure-path unit test per new Server Action (Req 13.1): `personal-number.test.ts`, `caregiver-contact-numbers.test.ts`, `test-call.test.ts`, `test-alert.test.ts`, `senior-preferences.test.ts`.
- `scripts/stripe-setup.test.ts` — mocked Stripe client, no network call (Req 13.5): new product/price creation, lookup-key reuse, out-of-range Family price rejection, missing `STRIPE_SECRET_KEY`, live-mode key without `--live`.
- Render tests for `/caregiver` (empty state showing the Add-senior form, populated state with Setup_Checklist, warning banner with zero Caregiver_Contact_Numbers) and `/senior` (default preferences, customized preferences, hidden sections) (Req 13.6).
- `listener-tools.test.ts` (extend existing) — `placeAlertCall` now dials the resolved `loadEscalationTarget`, verified with a fixture that has no Primary_Family_Contact but one Caregiver_Contact_Number.

All tests use only fake phone numbers, fake Stripe keys, and fake price ids (Req 13.7); none read `.env` or `.env.production`. `npx tsc --noEmit` and `npx eslint src scripts` must pass after implementation (Req 13.8), and the Prisma migration adding `CaregiverContactNumber`, `SeniorPreferences`, and the new `SeniorProfile`/`ProtectionNumber` columns ships with the implementation, with a reminder to restart `npm run dev` afterward (Req 13.9).
