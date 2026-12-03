# Design Document: Protection Number Direct Dial

## Overview

The Protection_Number becomes the Senior's public number. Callers dial it directly. The Operator_System screens the call and bridges legitimate calls to the private Personal_Number.

The inbound call path already handles this. SignalWire sends the same webhook for a Direct_Dial_Call and for a Forwarded_Call (`call.to` is the Protection_Number, `call.from` is the original caller), and `src/app/api/telephony/inbound/route.ts` resolves the Senior from `call.to` only. The design therefore changes five things around that path and leaves classification, the Screener, the Conference, the Senior_Leg, the Listener, whispers and family dial-in alone.

1. **Routing decision.** A new pure function decides what to do with an inbound call. It adds two checks that do not exist today: a missing or invalid Personal_Number, and a Loop_Call.
2. **Saved_Contact bridge.** `buildKnownContactConnectSwml` gains a 30 second `connect.timeout`, a caller ID choice, and a `result` branch that handles an Unreachable_Result. Today it has no timeout (SignalWire default is 60 s) and no fallback, so a Caller can hear silence or SignalWire's default hangup.
3. **Unreachable route.** A new Webhook_Token protected route plays the not-available notice and records `senior_no_answer`.
4. **Personal_Number validation.** `savePersonalNumber` rejects a number equal to the Senior's own Protection_Number.
5. **Wording.** Dashboard, Senior_Dashboard, `TEST_CALL_MESSAGE`, privacy page and consent text stop describing forwarding.

No schema change, no migration, no change to the inbound URL, the `relay_script` handler or the Webhook_Token (Requirement 7).

### Research findings that shape the design

- **`connect` parameters** ([SWML connect reference](https://signalwire.com/docs/swml/reference/calling/connect)). Single-destination `connect` accepts `to`, `from` (E.164 caller ID), `timeout` (seconds, default 60), `answer_on_bridge`, and `result`. `result` runs when the peer leg ends and is a switch on `connect_result`, which is `connected` or `failed`. The reference also says that when `connect` fails, the `result` block runs first and then the caller is disconnected. `from_name` applies to SIP only and is not used.
- **Transfer to a URL receives the same payload.** The steering file records that SignalWire POSTs the `{ call, vars, envs, params }` payload on every fetch that SWML triggers, including `transfer` to a URL. The unreachable route relies on this to learn which call failed.
- **Caller ID acceptance is unknown.** No document or live test says whether SignalWire accepts an arbitrary Caller number as `connect.from`. Carriers commonly reject or rewrite caller IDs the account does not own or verify. Requirement 2.5 asks for a live test to settle it, and that test has not run. The design therefore ships a safe default and a single switch (see Decision 2).
- **`ai_sidecar`, `ai`, `join_conference` and REST dial** are unchanged and stay as documented in `signalwire-call-flow`.

### Design decisions

| # | Decision | Rationale |
|---|---|---|
| 1 | Put the new routing rules in one pure function, `decideInboundRoute`, in `src/lib/inbound-routing.ts`. The route handler performs IO and maps the decision to SWML and CallRecords. | The route is hard to test with Prisma mocks. A pure function supports the invariant, confidentiality and equivalence properties in Requirement 10 without mocks. This follows the existing `classifyCaller` pattern. |
| 2 | Caller ID for the Saved_Contact leg defaults to the Protection_Number. A constant `SAVED_CONTACT_CALLER_ID_MODE` (`"protection_number"` or `"caller"`) selects the Caller's own number. It changes only after the live call in Requirement 2.5 shows the senior's phone displays it. | The Protection_Number is a number the project owns, so SignalWire accepts it (the Senior_Leg already uses it). A rejected `from` would fail the bridge and strand every Saved_Contact, which is worse than showing an unfamiliar number. The default satisfies Requirement 2.1's "otherwise" branch. |
| 3 | On `connect` failure, `result.failed` transfers to a new route, `/api/telephony/unreachable`, instead of playing inline. | Inline SWML cannot write a CallRecord. The route can record `senior_no_answer` and return the notice in one place. It carries the CallRecord id, so no new column is needed. |
| 4 | Order of checks in the inbound route: unknown Protection_Number, then Forwarding_Gate, then Personal_Number validity, then Loop_Call, then classification. | Matches Requirements 1.6, 4.1 and 5.3. The loop check runs before the Saved_Contact check, so a Personal_Number saved as a contact cannot loop. It also runs before the Blocked check so the `blocked` record and spoken notice are the loop ones. |
| 5 | Keep `ProtectionNumber.personalNumber` as the value the inbound route reads. Treat an empty string or a value that fails E.164 validation as missing. | The column is non-nullable, so "missing" is an empty or malformed string. `savePersonalNumber` mirrors the value onto an `active` ProtectionNumber, and the inbound route reads the row on every call, so a change applies to the next call (Requirement 4.4). |
| 6 | Reuse `senior_no_answer` for the missing-number record and for the Saved_Contact unreachable record. | Requirements 3.2 and 4.2 name it, and `labelForDisposition` and `senior-home.ts` already label it. |

## Architecture

```mermaid
flowchart TD
    C[Caller dials Protection_Number] --> SW[SignalWire relay_script]
    F[Caller dials Senior phone that forwards] --> SW
    SW -->|POST call.to, call.from| IN[/api/telephony/inbound/]
    IN --> RES{Senior resolved from call.to?}
    RES -- no --> END1[notice + hangup]
    RES -- yes --> GATE{Forwarding_Gate active?}
    GATE -- no --> NF[not_forwarded record + notice + hangup]
    GATE -- yes --> PN{Personal_Number valid E.164?}
    PN -- no --> UN[senior_no_answer record + not-available notice + hangup]
    PN -- yes --> LOOP{Caller == Personal_Number?}
    LOOP -- yes --> LP[blocked record + loop notice + hangup]
    LOOP -- no --> CL{classifyCaller}
    CL -- blocked --> BL[blocked record + hangup]
    CL -- saved --> SC[connect timeout 30 + result.failed]
    CL -- unknown --> AI[Screener ai verb]
    SC -- failed --> UR[/api/telephony/unreachable/]
    UR --> NOTE[senior_no_answer record + not-available notice + hangup]
    AI -->|connect_call| CONF[Conference + Senior_Leg, unchanged]
```

### Sequence: Saved_Contact, Senior does not answer

```mermaid
sequenceDiagram
    participant C as Caller
    participant SW as SignalWire
    participant IN as inbound route
    participant UR as unreachable route
    participant DB as Database
    C->>SW: dials Protection_Number
    SW->>IN: POST call payload
    IN->>DB: create CallRecord (known_contact, connected)
    IN-->>SW: answer, connect(to Personal_Number, timeout 30, result.failed -> transfer)
    SW->>SW: rings Personal_Number for up to 30 s
    SW->>UR: POST (transfer), record id in query
    UR->>DB: update CallRecord to senior_no_answer
    UR-->>SW: play not-available notice, hangup
    SW-->>C: "The person you are calling is not available right now..."
```

The inbound route writes the CallRecord before the bridge result is known, as it does today. The unreachable route corrects it afterwards.

## Components and Interfaces

### `src/lib/inbound-routing.ts` (new, pure)

```ts
export const INBOUND_ROUTES = {
  seniorUnknown: "senior_unknown",
  gateInactive: "gate_inactive",
  personalNumberMissing: "personal_number_missing",
  loop: "loop",
  blocked: "blocked",
  saved: "saved",
  unknown: "unknown",
} as const;

export interface InboundRouteInput {
  readonly rawCaller: string;
  readonly personalNumber: string | null;   // ProtectionNumber.personalNumber
  readonly gateActive: boolean;
  readonly defaultRegion: DefaultRegion;
  readonly blockedNumbers: readonly ClassifiableNumber[];
  readonly savedContacts: readonly KnownContact[];
}

export type InboundRouteDecision =
  | { route: "gate_inactive" }
  | { route: "personal_number_missing" }
  | { route: "loop"; callerE164: string }
  | { route: "blocked"; callerE164: string }
  | { route: "saved"; callerE164: string; contact: KnownContact }
  | { route: "unknown"; classification: UnknownCaller };

export const decideInboundRoute = (input: InboundRouteInput): InboundRouteDecision;
export const isUsablePersonalNumber = (value: string | null): value is string; // valid E.164, +-prefixed
```

`decideInboundRoute` applies the order from Decision 4 and calls `classifyCaller` and `normalizeToE164` unchanged. It never reads the webhook envelope, so a Forwarded_Call and a Direct_Dial_Call with the same `to` and `from` get the same decision. If the Caller number does not normalize, the loop check is skipped and `classifyCaller` returns Unknown with `normalizationFailed` (Requirement 5.5).

The loop comparison uses `matchesKnownContact(callerE164, personalNumber)`, the same exact-match helper used for contacts, after normalizing the stored Personal_Number with the same region default.

### `src/lib/swml.ts` (changed)

```ts
export const SENIOR_UNAVAILABLE_NOTICE =
  "The person you are calling is not available right now. Please try again later.";
export const LOOP_CALL_NOTICE =
  "This number cannot be called from the phone it connects to.";
export const SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS = 30;

export interface KnownContactConnectInput {
  readonly personalNumberE164: string;
  readonly callerIdE164: string;       // chosen by the route per SAVED_CONTACT_CALLER_ID_MODE
  readonly unreachableUrl: string;     // token URL with the CallRecord id
}

// answer -> connect { to, from, timeout: 30, result: { failed: [transfer unreachableUrl], default: [hangup] } }
export const buildKnownContactConnectSwml = (input: KnownContactConnectInput): SwmlDocument;

export const buildSeniorUnavailableSwml = (): SwmlDocument;   // answer, play notice, hangup
export const buildLoopCallSwml = (): SwmlDocument;            // answer, play notice, hangup
```

- `buildKnownContactConnectSwml` changes signature from a single string to an input object. Its callers are the inbound route and its tests.
- `buildKnownContactConnectSwml` contains no `ai` or `ai_sidecar` verb.
- The `result` object keys follow the switch semantics in the SWML reference: `failed` for `connect_result: failed`, `default` for a completed bridge. `result.default` is `hangup` so a normal call that ends does not fall through to the next instruction.
- `TEST_CALL_MESSAGE` text changes to: "This is a test call from the Operator. Your protection is set up and calls to your public number are screened and then connected to you. No action is needed."
- `buildBlockedSwml` already exists in the inbound route (a bare `hangup`) and stays there.
- The existing `FORWARDING_INACTIVE_NOTICE` ("This number is not accepting calls right now.") is the notice for Requirement 1.6 and stays.

### `src/lib/telephony-urls.ts` (changed)

```ts
export const unreachableUrl = (callRecordId: string): string =>
  tokenUrl("/api/telephony/unreachable", { record: callRecordId });
```

It follows the existing `tokenUrl` pattern. It is never logged.

### `src/app/api/telephony/inbound/route.ts` (changed)

After the gate check the handler calls `decideInboundRoute` and maps the result:

| Decision | CallRecord (one per call) | SWML |
|---|---|---|
| `personal_number_missing` | `callerNumber`, `startedAt`, `endedAt`, `screeningOutcome` and `disposition`: `senior_no_answer` is stored in `screeningOutcome`, `disposition: declined` | `buildSeniorUnavailableSwml()` |
| `loop` | `screeningOutcome: blocked`, `disposition: blocked`, caller number | `buildLoopCallSwml()` |
| `blocked` | unchanged | unchanged `hangup` |
| `saved` | unchanged (`known_contact`, `connected`, `knownContactName`) | `buildKnownContactConnectSwml(...)` |
| `unknown` | unchanged (normalization failure record only) | unchanged Screener SWML |

For `saved`, the route creates the CallRecord first, then builds `unreachableUrl(record.id)`. `callerNumber` stays the normalized original Caller number whatever caller ID is presented (Requirement 2.4).

`parseInboundCall` already reads `call.from_number ?? call.from`. The steering file says the field is `call.from`, and `from_number` is not in the documented payload. The existing order handles both, so no change is needed.

### `src/app/api/telephony/unreachable/route.ts` (new)

- `POST` only. `verifyWebhookToken` first, then `verifySignalwireSignature` when the header is present. These are the same checks as the inbound route (Requirement 8.4).
- Reads `record` from the query. Updates that CallRecord only if it exists, its `disposition` is `connected` and `screeningOutcome` is `known_contact`. This guard makes a repeated fetch harmless and stops the route from overwriting a record it should not touch. The update sets `endedAt`, `screeningOutcome: senior_no_answer` and `disposition: declined`.
- Always returns `buildSeniorUnavailableSwml()` as `application/json`, including when the record is missing or the database fails, so the Caller never hears silence. Errors go through `logError` with no number, token or URL.

### `src/app/actions/personal-number.ts` (changed)

After normalization succeeds, load the Senior's `protectionNumber.e164Number`. If the normalized value equals it, return `{ ok: false, code: "invalid_personal_number", message: "The personal number cannot be the protection number." }` before the transaction. Nothing is written. The existing error code is reused, so `PersonalNumberErrorCode` and its callers do not change.

The current action has no way to clear the number: an empty string fails normalization and is rejected. Requirement 4.4's "clears" therefore cannot happen through the UI today. The inbound route still handles an empty stored value defensively, because the ProtectionNumber copy can be empty or malformed for other reasons (older rows, manual edits). This design does not add a clear action.

### Dashboard

- `src/lib/dashboard/caregiver.ts`: add `personalNumberUsable: boolean` to `SeniorDetail`, computed with `isUsablePersonalNumber` from the stored value. `maskedPersonalNumber` stays masked-only (Requirement 8.3). The raw number is not added to the view model.
- `caregiver/page.tsx`:
  - Rename the `Call forwarding` label to `Call screening`, with the same `Active` / `Not active` values.
  - Rename the heading `Call forwarding is not active yet` to `Call screening is not active yet`.
  - Add a page-level `role="alert"` warning in the existing pattern (`rounded-2xl border border-lamp bg-lamp/15 px-5 py-4 text-sm`) when the Protection_Number is `active` and `personalNumberUsable` is false: "Calls to the public number cannot reach {name} until a personal number is saved." No new colors.
- `protection-number-controls.tsx` (active state):
  - Label `Protection number` becomes `Public number`.
  - The forwarding paragraph becomes Share_Guidance: "Give this number to family, friends and businesses, and use it on forms and accounts instead of {the senior's} personal number. Calls are screened, then connected to the personal number."
  - A second line covers Requirement 5.4 and 7.5: "If the personal number still forwards calls to this number, turn that forwarding off. Otherwise a connected call is sent straight back here."
  - Keep the masked display, `Show full number` and `Copy`. Update the doc comment that says Copy is for "call forwarding".
  - The component receives no new props. The missing-number warning lives on the page, not in this component.
- `senior/page.tsx`: the `Call forwarding` label becomes `Call screening`. Add a row "Give this number to others" showing the full Protection_Number with `break-all`, using the existing `em`-based sizes and CSS-variable colors. `FORWARDING_STATES` and `forwardingStatus` keep their names, since they are internal and the gate is unchanged.
- `disposition-labels.ts` and `senior-home.ts`: `senior_no_answer` is already labelled. Only the missing-number path is new data, and it uses the same value.
- Privacy page (`src/app/privacy/page.tsx`, lines 73-77 and 129-132) and the consent text (`src/app/actions/consent.ts` message and consent UI strings): replace "calls are forwarded" and "call forwarding" with screening and connecting wording. The consent record, its fields and its withdrawal behavior do not change. The withdrawal message becomes: "Consent withdrawn. Calls to the public number are no longer connected to the senior."

## Data Models

No Prisma change and no migration.

| Existing field | Use in this feature |
|---|---|
| `ProtectionNumber.e164Number` | Public number. The only key used to resolve the Senior. |
| `ProtectionNumber.personalNumber` | Bridge target. Empty or malformed means missing. |
| `CallRecord.callerNumber` | Original normalized Caller number, never the presented caller ID. |
| `CallRecord.screeningOutcome` / `disposition` | `senior_no_answer` / `declined` for missing and unreachable. `blocked` / `blocked` for a Loop_Call. |
| `KnownContact`, `BlockedNumber` | Classification, unchanged. |

Stored `senior_no_answer` CallRecords use `screeningOutcome = senior_no_answer` and `disposition = declined`. `CALL_DISPOSITIONS` has no `senior_no_answer` value and the disposition column is constrained by it, so the outcome goes in `screeningOutcome`, which `labelForDisposition` already maps. The implementation must confirm which of the two fields the call-history row renders (see `call-display.ts`) and use that one for the label in Requirement 3.6.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These properties cover `decideInboundRoute`, the SWML builders and `savePersonalNumber`. Telephony behavior (what SignalWire does with `connect.timeout`, `result` and `from`) cannot be proven by properties and is covered by the live test checklist.

Reflection: the prework items for "direct equals forwarded" (1.1, 7.1, 10.4) are one property. "Loop iff equal" (5.1, 5.3, 10.2) is one property. "No dial for terminal outcomes" merges 1.4, 4.1 and 9.2. Saved_Contact document shape merges 1.3, 3.1 and 9.3. Confidentiality (1.5, 2.3, 10.3) is separate because it ranges over every route.

### Property 1: Loop_Call if and only if the numbers match

*For any* Caller number, Personal_Number, saved contact list and blocked list (including lists that contain the Personal_Number), when the Forwarding_Gate is active and the Personal_Number is valid, `decideInboundRoute` returns `loop` exactly when the normalized Caller number equals the normalized Personal_Number. When the Caller number does not normalize, it never returns `loop`.

**Validates: Requirements 5.1, 5.3, 5.5, 10.2**

### Property 2: Invalid Personal_Number never reaches the Screener or a dial

*For any* stored Personal_Number string that is empty or is not a valid E.164 number, and any Caller, `decideInboundRoute` returns `personal_number_missing` when the gate is active, and the resulting SWML contains no `connect`, `ai`, `ai_sidecar` or `join_conference` verb.

**Validates: Requirements 4.1**

### Property 3: Terminal routes never dial

*For any* input whose decision is `gate_inactive`, `personal_number_missing`, `loop` or `blocked`, the SWML built for it contains no `connect`, `ai`, `ai_sidecar` or `join_conference` verb, so no AI cost or dial results.

**Validates: Requirements 1.4, 1.6, 4.1, 5.1, 9.2**

### Property 4: Direct dial and forwarded calls route identically

*For any* pair `(to, from)`, the decision for a webhook shaped as a Direct_Dial_Call and for a webhook shaped as a Forwarded_Call (different envelope fields such as `direction`, `headers` and `vars`, same `call.to` and `call.from`) is the same.

**Validates: Requirements 1.1, 7.1, 10.4**

### Property 5: Saved_Contact bridge is bounded and AI-free

*For any* Personal_Number, caller ID and unreachable URL, the Saved_Contact SWML contains exactly one `connect` whose `to` is the Personal_Number and whose `timeout` is 30, a `result.failed` branch that transfers to the unreachable URL, and no `ai` or `ai_sidecar` verb.

**Validates: Requirements 1.3, 3.1, 9.3**

### Property 6: The Personal_Number is not exposed to the Caller

*For any* Senior, Personal_Number and Caller, the serialized SWML for every route other than `saved` does not contain the Personal_Number. For `saved`, the Personal_Number appears only as `connect.to`, and no `from`, `play`, `say` or notice text contains it.

**Validates: Requirements 1.5, 2.3, 10.3**

### Property 7: A Personal_Number equal to the Protection_Number is rejected

*For any* Protection_Number and any formatting of that same number (with or without `+`, spaces, dashes or parentheses), `savePersonalNumber` returns `invalid_personal_number` and performs no write.

**Validates: Requirements 4.5**

## Error Handling

| Situation | Behavior |
|---|---|
| Database error in the inbound route | Existing behavior: log, answer, play the inactive notice, hang up. |
| Unknown Protection_Number (`call.to` matches no Senior) | Existing: notice and hangup. |
| Gate inactive | Existing: `not_forwarded` record, notice, hangup. |
| Personal_Number empty or invalid | Not-available notice, `senior_no_answer` record. The Screener is not started, no dial is made. Same wording as an unreachable Senior, so the Caller learns nothing about why (Requirement 3.4). |
| Caller is the Personal_Number | Loop notice, `blocked` record. |
| Caller number hidden or malformed | Loop check skipped. Unknown Caller, `normalizationFailed` record, Screener runs. |
| Saved_Contact bridge fails (busy, declined, no answer in 30 s, failed dial) | `result.failed` transfers to the unreachable route. |
| Unreachable route cannot find or update the record | Still returns the notice SWML. Logs the error without numbers or tokens. |
| Unreachable route fetch itself fails | SignalWire drops the Caller after the `result` block. The CallRecord stays `known_contact`/`connected`. This is the known gap of recording through a URL fetch, and the live test for a busy Senior checks it. |
| Missing or wrong Webhook_Token on the unreachable route | `401`, as for every telephony route. |
| `savePersonalNumber` equals Protection_Number | Validation error, stored value unchanged. |
| Logging | No log line contains the full Personal_Number, the Webhook_Token or a webhook URL (Requirement 8.5). New code uses `logError` and never interpolates these values. |

Unknown-Caller unreachable handling stays with `call-session.ts` and the dial-status route (`senior_no_answer`, message kept on the CallRecord). Those paths are unchanged.

## Testing Strategy

### Property-based tests

Library: `fast-check` with Vitest, as in the existing `*.property.test.ts` files. Each property is one test with at least 100 runs, tagged `Feature: protection-number-direct-dial, Property N: <text>`.

| File | Properties |
|---|---|
| `src/lib/inbound-routing.property.test.ts` | 1, 2, 4 |
| `src/lib/swml-direct-dial.property.test.ts` | 3, 5, 6 |
| `src/app/actions/personal-number.property.test.ts` | 7 (Prisma mocked, as in `actions.provisioning.property.test.ts`) |

Generators include formatting variants of the same number (`+1 (555) 010-0199`, `5550100199`), hidden or empty caller strings, saved and blocked lists that contain the Personal_Number, and malformed stored Personal_Numbers.

### Example and unit tests

- `buildKnownContactConnectSwml`: both caller ID modes, 30 s timeout, `result.failed` transfer target, `default` hangup.
- `buildSeniorUnavailableSwml`, `buildLoopCallSwml`: exact notice text.
- Inbound route (`route.test.ts`, extended): missing Personal_Number, loop, Saved_Contact with the unreachable URL, one CallRecord per call in each branch, `callerNumber` is the original number, the route re-reads `ProtectionNumber` on every call (Requirement 4.4).
- Unreachable route: 401 without token, updates only a `known_contact`/`connected` record, repeated fetch is harmless, returns the notice when the record is missing.
- `TEST_CALL_MESSAGE` contains "screened" and not "forwarded".
- Dashboard render tests: the missing-number warning shows only when `active` and unusable, Share_Guidance and the forwarding-off line render, masked display, `Show full number` and `Copy` remain.
- Wording regression (Requirement 10.5): render the Dashboard and Senior_Dashboard and assert the absence of "turn on call forwarding" and the label "Call forwarding". Existing tests that assert the old text are updated.
- Withdrawal message and privacy page text.

### Why not property tests for the rest

Dashboard wording, labels, and route wiring are UI rendering and side-effect operations. They use example tests with mocks. SignalWire behavior is not testable by mocks, per the steering file.

### Live tests (Live_Test_Checklist)

Add to `docs/live-call-protection-checklist.md`. Each item is done only after a real call.

1. Saved_Contact dials the Protection_Number and reaches the Senior. Record the caller ID the Senior's phone shows with the default mode, then switch `SAVED_CONTACT_CALLER_ID_MODE` to `caller` and record whether SignalWire accepts it and what the phone shows. Fix the constant to the result (Requirement 2.5).
2. Unknown_Caller is screened and bridged. Record the caller ID on the Senior_Leg.
3. Saved_Contact calls and the Senior does not answer. Confirm the timeout is 30 s, the notice plays, the CallRecord becomes `senior_no_answer`.
4. Saved_Contact calls and the Senior's line is busy or declines. Same checks. This also proves the `result.failed` transfer fires and that SignalWire fetches the unreachable route.
5. Missing Personal_Number: notice plays, no Screener, record written.
6. Call from the Personal_Number: loop notice, `blocked` record.
7. Senior phone still forwards to the Protection_Number: a screened call bridges, and the dashboard guidance shows.
8. Confirm `connect.result` keys `failed` and `default` behave as designed. If `default` does not stop a normal call from falling through, adjust the builder.
