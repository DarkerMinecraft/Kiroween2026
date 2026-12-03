# Design Document

## Overview

Today provisioning a Senior's Protection_Number is a manual step: a Caregiver adds the Senior, then clicks "Get protection number" on the Dashboard. This feature makes that step automatic. When `addSenior` successfully assigns a Paid_Seat to a new Senior, the System schedules provisioning to run after the HTTP response is sent, using Next.js's `after()`. The scheduled work reuses the existing `provisionProtectionNumber` Server Action unchanged — no SignalWire or database logic is duplicated.

Three behaviors are new on top of the existing action:

1. **Auto-trigger**: `addSenior` schedules provisioning via `after()` instead of requiring a second Caregiver click.
2. **Stale-provisioning recovery**: a `provisioning` row older than 5 minutes is treated as eligible for retry, closing the gap where a crashed background task would otherwise leave a Senior stuck forever.
3. **Dashboard polling**: the Dashboard re-fetches a Senior's `provisioningState` every 3 seconds while it is `provisioning`, so the Caregiver sees the number appear without reloading.

The manual "Get protection number" / "Try again" button stays as the retry path: it calls the same `provisionProtectionNumber` action the automatic trigger uses.

## Architecture

```mermaid
sequenceDiagram
    participant C as Caregiver (browser)
    participant A as addSenior (Server Action)
    participant AF as after() callback
    participant P as provisionProtectionNumber
    participant SW as SignalWire REST API
    participant DB as Prisma / Postgres

    C->>A: submit "Add senior" form
    A->>DB: createSeniorProfile + assignSeatToSenior
    A->>AF: after(() => provisionProtectionNumber(...))
    A-->>C: return result (seat assigned, senior created)
    Note over C,A: Req 1.3: response does not wait on AF
    AF->>P: provisionProtectionNumber({ caregiverUserId, seniorId })
    P->>DB: set provisioningState = "provisioning"
    P->>SW: purchase + configure inbound handler
    SW-->>P: success or TelephonyError
    P->>DB: set provisioningState = "active" | "failed"

    loop every 3s while provisioning
        C->>DB: (via Server Action) re-fetch provisioningState
    end
```

```mermaid
stateDiagram-v2
    [*] --> none
    none --> provisioning: addSenior schedules provisioning (seat assigned, valid Personal_Number, no active row)
    provisioning --> active: purchase + configure succeed
    provisioning --> failed: SignalWire error, or stale (>5 min)
    failed --> provisioning: Caregiver clicks "Try again" / provisioning re-run
    active --> none: Caregiver releases the number
```

No new server process, queue, or cron job is introduced. `after()` runs the callback on the same Next.js server instance that handled the request, inside the same request-scoped `fetch`/Prisma context, after the response stream is flushed. This keeps the change confined to the existing Server Actions and avoids new infrastructure.

## Components and Interfaces

### 1. `scheduleAutomaticProvisioning` (new, `src/app/actions/provisioning.ts`)

```ts
export const scheduleAutomaticProvisioning = (params: {
  readonly caregiverUserId: string;
  readonly seniorId: string;
}): void => {
  after(async () => {
    try {
      await provisionProtectionNumber(params);
    } catch {
      // provisionProtectionNumber already records provisioningState = "failed"
      // on a TelephonyError; a non-Telephony exception is swallowed here
      // because after() has no caller left to report to (Req 1.3).
    }
  });
};
```

- Wraps `after` from `next/server` so the call site (`addSenior`) stays a thin trigger and the retry/manual path keeps calling `provisionProtectionNumber` directly, with no behavioral drift between the two entry points.
- Takes no seat/personal-number validation of its own — all of that lives in `provisionProtectionNumber`, which already short-circuits on an existing active row (Req 1.5) or an invalid Personal_Number (Req 1.4).
- Never throws out of `addSenior`; `after()` callbacks run outside the response lifecycle, so there is nothing left to catch a throw.

### 2. `addSenior` (modified, `src/app/(dashboard)/caregiver/actions.ts`)

After `assignSeatToSenior` succeeds, call `scheduleAutomaticProvisioning({ caregiverUserId, seniorId: result.seniorId })` before returning. This satisfies Req 1.1–1.3: provisioning starts without a further Caregiver click, and the Server Action's returned `DashboardActionResult` is unaffected by how long the SignalWire call takes.

```ts
export const addSenior = async (input: {...}): Promise<DashboardActionResult> => {
  // ...existing seat lookup...
  const result = await createSeniorProfileAction({ ...input, caregiverUserId });
  if (result.ok) {
    await assignSeatToSenior(seatId, result.seniorId);
    scheduleAutomaticProvisioning({ caregiverUserId, seniorId: result.seniorId });
  }
  return finish(result);
};
```

### 3. `provisionProtectionNumber` (modified, `src/app/actions/provisioning.ts`)

Three changes to the existing action, all inside the current try/catch structure — no change to its public signature or `ActionResult` shape:

- **Stale-provisioning check (Req 3.5, 3.6)**: when the existing row's `provisioningState` is `provisioning`, compare `updatedAt` to `Date.now()`. If less than 5 minutes old, return the existing `already_active`-style rejection (new code `"provisioning_in_progress"`) without calling SignalWire. If 5 minutes or older, treat it the same as a `failed` row and continue to purchase.
- **Area-code fallback retry (Req 2.5)**: `purchaseNumber` is called once with the requested/default area code. If it throws a `TelephonyError` whose message indicates no purchasable numbers were found for that area code, retry exactly once through a new `purchaseNumber({ areaCode: undefined })` path that omits the `areacode` filter (falls back to `searchAvailable`-style unrestricted search). Any other `TelephonyError`, or a second failure, propagates to the existing failure handling.
- **Release-on-configure-failure (Req 2.6)**: in the existing `catch` around `configureInboundHandler`, call `releaseNumber(purchased.signalwireId)` before returning the `telephony_error` result, so a purchased-but-unconfigured number is never left billed. A failure from `releaseNumber` itself is logged (not re-thrown) so the original configure failure is still what the Caregiver sees.

### 4. `purchaseNumber` (modified, `src/lib/signalwire.ts`)

`PurchaseNumberParams.areaCode` becomes optional. When omitted, the search query omits `areacode` entirely (unrestricted search), matching Req 2.5's fallback. The 3-digit validation in `provisionProtectionNumber` still runs before any call, so a caller-supplied bad area code is rejected exactly as today (Req 1.6 unchanged).

### 5. `isProvisioningStale` (new, `src/lib/constants.ts` or a small new `src/lib/provisioning-staleness.ts`)

```ts
export const PROVISIONING_STALE_MS = 5 * 60 * 1000;

export const isProvisioningStale = (updatedAt: Date, now: Date = new Date()): boolean =>
  now.getTime() - updatedAt.getTime() > PROVISIONING_STALE_MS;
```

Pure function, used by both `provisionProtectionNumber` (to decide whether to re-purchase) and the Dashboard read path (`getSeniorDetail` or equivalent) so a stale `provisioning` row renders as `failed` to the Caregiver (Req 3.5) even before anyone clicks "Try again".

### 6. Dashboard read path (modified, wherever `detail.protectionNumber.provisioningState` is assembled for `page.tsx`)

When the stored state is `provisioning` and `isProvisioningStale(protectionNumber.updatedAt)` is true, the value handed to `ProtectionNumberControls` is `"failed"` instead of `"provisioning"`. The underlying database row is left untouched by the read path; the next write path (a retry) is what actually flips the row, per the state diagram above.

### 7. `ProtectionNumberControls` (modified, `src/app/(dashboard)/caregiver/_components/protection-number-controls.tsx`)

- **Reveal control (Req 4.2)**: add a "Show full number" toggle button next to the existing masked display and Copy button, following the `SECONDARY` pill recipe already used for Copy. Toggling shows the unmasked `protectionNumber` value (already passed into the component today) in place of `maskPhoneNumber(protectionNumber)`; toggling again re-masks it. No new prop or Server Action is needed — the full number is already in the client bundle for Copy to work.
- **Provisioning status copy (Req 3.2, 4.5)**: when `provisioningState === "failed"`, keep the existing fixed message exactly as shipped: "We could not get a protection number. Please try again." When `provisioningState === "provisioning"`, render a status line ("Setting up this senior's protection number…") instead of any number, and keep the button disabled and labeled "Provisioning…" (already implemented via `isBusy`).
- **Polling (Req 5.1–5.3)**: add a client-side effect, active only while `provisioningState === "provisioning"`, that calls a new read-only Server Action `getProvisioningState({ seniorId })` every 3 seconds via `setInterval`, and calls `router.refresh()` when the fetched state differs from `"provisioning"`. The interval is cleared on unmount and whenever the state stops being `"provisioning"` (Req 5.2, 5.3).

### 8. `getProvisioningState` (new, thin read-only Server Action, `src/app/(dashboard)/caregiver/actions.ts`)

```ts
export const getProvisioningState = async (input: {
  seniorId: string;
}): Promise<{ ok: true; provisioningState: ProvisioningState } | { ok: false; code: "unauthorized" }> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return { ok: false, code: "unauthorized" };
  const denied = await requireLink(caregiverUserId, input.seniorId);
  if (denied) return { ok: false, code: "unauthorized" };
  const row = await prisma.protectionNumber.findUnique({
    where: { seniorId: input.seniorId },
    select: { provisioningState: true, updatedAt: true },
  });
  if (!row) return { ok: true, provisioningState: PROVISIONING_STATES.none };
  const state = row.provisioningState === PROVISIONING_STATES.provisioning && isProvisioningStale(row.updatedAt)
    ? PROVISIONING_STATES.failed
    : (row.provisioningState as ProvisioningState);
  return { ok: true, provisioningState: state };
};
```

Reuses `assertCareLink`'s authorization boundary (via the existing `requireLink` helper already used by every other action in this file) so Req 4.6/4.7's scoping applies to the polling endpoint too, not only to the initial page render.

## Data Models

No schema migration is required. The existing `ProtectionNumber` model already carries every field this feature reads or writes:

```prisma
model ProtectionNumber {
  id                String        @id @default(cuid())
  seniorId          String        @unique
  senior            SeniorProfile @relation(fields: [seniorId], references: [id], onDelete: Cascade)
  e164Number        String        @unique
  personalNumber    String
  signalwireId      String?
  provisioningState String        @default("none") // PROVISIONING_STATES
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt
}
```

`updatedAt` (already present, Prisma-managed) is the field the staleness check reads — every state transition in `provisionProtectionNumber` already runs through `upsert`/`update`, which bumps it automatically. `PROVISIONING_STATES` (`src/lib/constants.ts`) already includes `releasing`, which this feature does not use; no new state value is added.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Adding a senior with a seat always schedules provisioning

*For any* Caregiver, valid Personal_Number, and successful Paid_Seat assignment, calling `addSenior` SHALL result in `provisionProtectionNumber` being invoked for the new Senior at least once, with no additional Caregiver action.

**Validates: Requirements 1.1**

### Property 2: Provisioning state is set before the SignalWire purchase call

*For any* Senior entering provisioning, the `provisioningState` write of `"provisioning"` SHALL be observable (committed) strictly before `purchaseNumber` is invoked.

**Validates: Requirements 1.2**

### Property 3: `addSenior` does not wait on the SignalWire purchase

*For any* mocked SignalWire purchase latency, `addSenior` SHALL resolve its `DashboardActionResult` before the mocked purchase call resolves.

**Validates: Requirements 1.3**

### Property 4: Invalid Personal_Number blocks the purchase and leaves state unchanged

*For any* starting `provisioningState` and any string that is not a valid E.164 Personal_Number, running `provisionProtectionNumber` SHALL make zero calls to `purchaseNumber` and SHALL leave the Senior's `provisioningState` unchanged.

**Validates: Requirements 1.4**

### Property 5: An existing active number is never replaced

*For any* Senior whose `ProtectionNumber.provisioningState` is already `"active"`, running `provisionProtectionNumber` again SHALL make zero calls to `purchaseNumber` and SHALL leave the stored `e164Number` unchanged.

**Validates: Requirements 1.5**

### Property 6: Area code defaulting

*For any* provisioning request, the area code passed to the purchase step SHALL equal the caller-supplied 3-digit area code when one was supplied, and SHALL equal the configured default area code when none was supplied.

**Validates: Requirements 1.6**

### Property 7: A successful purchase and configuration yields a fully populated active record

*For any* mocked SignalWire purchase and configure call that both succeed, the resulting `ProtectionNumber` record SHALL have its `e164Number`, `signalwireId`, and `personalNumber` fields populated from that call's results and `provisioningState` SHALL equal `"active"`.

**Validates: Requirements 2.3**

### Property 8: Area-code search failure triggers exactly one unrestricted fallback search

*For any* area code for which the mocked search returns no candidates, `provisionProtectionNumber` SHALL perform exactly one additional search without an area-code restriction before reporting failure, and SHALL NOT perform more than one such fallback.

**Validates: Requirements 2.5**

### Property 9: A configuration failure after a successful purchase releases the number

*For any* mocked sequence where `purchaseNumber` succeeds and `configureInboundHandler` fails, `releaseNumber` SHALL be called exactly once with the id returned by the successful purchase.

**Validates: Requirements 2.6**

### Property 10: Any SignalWire failure during provisioning yields a failed record with no Personal_Number

*For any* mocked `TelephonyError` raised from either the purchase step or the configure step, the resulting `ProtectionNumber` record SHALL have `provisioningState` equal to `"failed"` and `personalNumber` equal to `""`.

**Validates: Requirements 3.1**

### Property 11: Staleness is a pure function of elapsed time

*For any* `updatedAt` timestamp and any current time, `isProvisioningStale` SHALL return `true` if and only if the elapsed time exceeds 5 minutes, and a Senior whose `provisioningState` is `"provisioning"` with a stale `updatedAt` SHALL be treated as eligible for retry.

**Validates: Requirements 3.5**

### Property 12: A fresh in-progress provisioning blocks a concurrent purchase

*For any* `ProtectionNumber` row in `"provisioning"` state whose `updatedAt` is less than 5 minutes old, invoking `provisionProtectionNumber` again for that Senior SHALL make zero calls to `purchaseNumber`.

**Validates: Requirements 3.6**

### Property 13: Concurrent provisioning purchases at most one number

*For any* interleaving of two concurrent `provisionProtectionNumber` calls for the same Senior starting from a `"failed"` or `"none"` state, across randomized delays in the mocked SignalWire calls, `purchaseNumber` SHALL be invoked at most once.

**Validates: Requirements 3.7**

### Property 14: Masked rendering always shows exactly the last 4 digits

*For any* valid E.164 phone number, `maskPhoneNumber` applied to it SHALL return a string containing exactly its last 4 digits and no other digit from the original number.

**Validates: Requirements 4.1**

### Property 15: Unauthorized Caregivers can never read or act on another Senior's number

*For any* Caregiver and Senior pair with no Care_Link between them, `provisionProtectionNumber`, `releaseProtectionNumber`, and `getProvisioningState` SHALL each return an unauthorized result and SHALL NOT expose or modify that Senior's `ProtectionNumber`.

**Validates: Requirements 4.6**

### Property 16: A Senior without a seat or active subscription is never provisioned

*For any* Senior with no assigned Paid_Seat and no active Subscription, `provisionProtectionNumber` SHALL return a rejection and SHALL make zero calls to `purchaseNumber`.

**Validates: Requirements 6.2**

### Property 17: Running provisioning twice in succession is idempotent

*For any* Senior in any starting `provisioningState` (`none`, `provisioning` fresh, `provisioning` stale, `active`, `failed`), running `provisionProtectionNumber` twice in succession SHALL leave exactly one `ProtectionNumber` record for that Senior and SHALL result in at most one purchased SignalWire number across both calls.

**Validates: Requirements 7.2**

**Property reflection**: Properties 4, 5, and 12 are each special cases of Property 17's broader idempotence statement (invalid number, active, and fresh-provisioning are three of the five starting states it covers). They are kept as separate properties because the requirements document states them as distinct numbered acceptance criteria (1.4, 1.5, 3.6) with independent failure messages and codes that a single combined test would obscure if it failed; Property 17 is kept as its own test because Requirement 7.2 names it explicitly as the idempotence property. Property 13 (concurrency) is not merged into Property 17 because it exercises a genuinely different mechanism (interleaving of two in-flight calls) rather than two sequential calls. Property 10 is written broadly enough to subsume the trial-mode-rejection case in Requirement 6.4, which is covered by an example test instead of a separate property.

## Error Handling

| Failure point | Handling | Requirement |
|---|---|---|
| `after()` callback throws a non-`TelephonyError` exception | Caught and swallowed inside `scheduleAutomaticProvisioning`; nothing to report to since the response already went out. The Senior is left in whatever state `provisionProtectionNumber` last wrote (`provisioning` or `none`), which the 5-minute staleness check will surface as retryable. | 1.3 |
| Invalid Personal_Number at provisioning time | Return existing `invalid_personal_number` `ActionResult`; no state change, no SignalWire call. | 1.4 |
| Existing active number | Return existing `already_active` `ActionResult`; no state change, no SignalWire call. | 1.5 |
| Fresh (`<5min`) in-progress provisioning | Return a new `provisioning_in_progress` `ActionResult`; no SignalWire call. | 3.6 |
| Stale (`≥5min`) in-progress provisioning | Treated as retryable: proceed to purchase as if the row were `failed`. | 3.5 |
| No purchasable number in requested area code | One fallback search without an area-code filter; if that also fails, record `failed` and report `telephony_error`. | 2.5 |
| Purchase succeeds, configure fails | Call `releaseNumber` on the purchased id (failure there is logged only), then record `failed` with no Personal_Number and report `telephony_error`. | 2.6, 3.1 |
| SignalWire purchase or configure throws for any other reason (including trial-mode rejection) | Record `failed` with no Personal_Number; the Dashboard shows the provider's message via the existing `telephony_error` `ActionResult.message`. | 3.1, 6.4 |
| No Paid_Seat and no active subscription | Reject before any SignalWire call with a new `no_active_seat` `ActionResult`. | 6.2 |
| Unauthorized Caregiver/Senior pair | Existing `authFailure()` path (`code: "unauthorized"`), reused unchanged by `getProvisioningState`. | 4.6 |
| Secrets in logs | No log statement in `signalwire.ts` or `provisioning.ts` ever interpolates `SIGNALWIRE_API_TOKEN`, the inbound handler URL, or a webhook token; `TelephonyError.message` only ever carries the provider's own response text or a fixed string. | 2.7 |

## Testing Strategy

**Property-based tests** (fast-check, already a project dependency, minimum 100 iterations each, tagged `Feature: senior-phone-number-provisioning, Property N: <text>`) implement Properties 1–17 above. The SignalWire client (`purchaseNumber`, `configureInboundHandler`, `releaseNumber`) is mocked in every property test; no test makes a real network call. Properties 1, 3, 13 use mocked timers/delays rather than real waits.

**Unit / example tests** cover the acceptance criteria classified as EXAMPLE or SMOKE during prework, which are not amenable to generated-input testing:

- Req 2.4: Dashboard renders the Protection_Number once `provisioningState` is `active` (existing dashboard render test, extended).
- Req 3.2: failed state renders the exact message "We could not get a protection number. Please try again."
- Req 3.3: failed state renders a "Try again" button that calls the provisioning action.
- Req 3.4: provisioning state disables the manual button and shows "Provisioning…" (already covered, kept).
- Req 4.2: clicking "Show full number" reveals the unmasked number; clicking again re-masks it.
- Req 4.3: clicking "Copy" calls `navigator.clipboard.writeText` with the exact stored E.164 value.
- Req 4.4: active state renders the call-forwarding instructions.
- Req 4.5: provisioning state renders a status message and no number.
- Req 5.1–5.3: using fake timers, assert a poll fires every 3 seconds while `provisioningState === "provisioning"`, that polling stops once the fetched state is `active` or `failed`, and that unmounting the component stops polling.
- Req 6.3: releasing a Protection_Number does not itself schedule a new `after()` provisioning call (verified by asserting `scheduleAutomaticProvisioning`/`purchaseNumber` is not invoked as a side effect of `releaseProtectionNumber`).
- Req 6.4: a mocked trial-mode-style rejection message from `purchaseNumber` is surfaced verbatim in the `ActionResult.message` and the Dashboard renders it.

**Out of scope for automated tests**: Req 2.1, 2.2 (already covered by existing `signalwire.ts` tests, unchanged by this feature), Req 2.7 and the "no credentials in logs" rule (enforced by code review, not generated input), Req 4.7 (subsumed by Property 15 and existing dashboard scoping tests), Req 7.1 (a meta-requirement satisfied by the aggregate of the above), and Req 7.3, which the `signalwire-call-flow` steering file states explicitly can only be proven by a real inbound test call, never by an automated test.
