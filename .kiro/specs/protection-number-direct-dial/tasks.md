# Implementation Plan: Protection Number Direct Dial

## Overview

The inbound call path already serves Direct_Dial_Calls and Forwarded_Calls the same way. This plan adds a pure routing decision (missing Personal_Number, Loop_Call), a bounded Saved_Contact bridge with an unreachable fallback route, a Personal_Number validation, and the wording changes that stop describing forwarding. All code is TypeScript. There is no schema change and no migration.

Project rules that apply while implementing: declare functions as arrow-function consts with named exports, never run `next build` while `npm run dev` runs (check with `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`), never read `.env` files, and never log the full Personal_Number, Webhook_Token or webhook URL.

## Tasks

- [x] 1. Add the pure inbound routing decision
  - [x] 1.1 Create `src/lib/inbound-routing.ts`
    - Export `INBOUND_ROUTES`, `InboundRouteInput`, `InboundRouteDecision`, `decideInboundRoute` and `isUsablePersonalNumber`
    - Apply the order: Forwarding_Gate, Personal_Number validity, Loop_Call, then `classifyCaller` (blocked, saved, unknown)
    - Compare the normalized Caller number with the normalized Personal_Number using `matchesKnownContact`; skip the loop check when the Caller number does not normalize
    - Do not read the webhook envelope, so a Forwarded_Call and a Direct_Dial_Call decide identically
    - _Requirements: 1.1, 1.4, 1.6, 4.1, 5.1, 5.3, 5.5, 7.1, 7.6_

  - [x] 1.2 Write property tests for the routing decision in `src/lib/inbound-routing.property.test.ts`
    - **Property 1: Loop_Call if and only if the numbers match**
    - **Property 2: Invalid Personal_Number never reaches the Screener or a dial**
    - **Property 4: Direct dial and forwarded calls route identically**
    - Use fast-check, at least 100 runs each, tagged `Feature: protection-number-direct-dial, Property N`
    - Generators: formatting variants of one number, hidden or empty caller strings, saved and blocked lists containing the Personal_Number, malformed stored Personal_Numbers
    - **Validates: Requirements 1.1, 4.1, 5.1, 5.3, 5.5, 7.1, 10.2, 10.4**

- [x] 2. Update SWML builders and telephony URLs
  - [x] 2.1 Change `src/lib/swml.ts`
    - Add `SENIOR_UNAVAILABLE_NOTICE`, `LOOP_CALL_NOTICE` and `SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS` (30)
    - Add the `SAVED_CONTACT_CALLER_ID_MODE` constant (`"protection_number"` default, or `"caller"`)
    - Change `buildKnownContactConnectSwml` to take a `KnownContactConnectInput` object and emit `connect { to, from, timeout: 30, result: { failed: [transfer unreachableUrl], default: [hangup] } }` with no `ai` or `ai_sidecar` verb
    - Add `buildSeniorUnavailableSwml` and `buildLoopCallSwml` (answer, play notice, hangup)
    - Replace `TEST_CALL_MESSAGE` with wording that says calls to the public number are screened and connected, not forwarded
    - Update existing callers and tests of `buildKnownContactConnectSwml` to the new signature
    - _Requirements: 1.3, 2.1, 2.2, 3.1, 3.2, 5.1, 6.6, 9.3_

  - [x] 2.2 Add `unreachableUrl(callRecordId)` to `src/lib/telephony-urls.ts`
    - Use the existing `tokenUrl("/api/telephony/unreachable", { record })` pattern
    - Never log the returned URL
    - _Requirements: 3.2, 8.4, 8.5_

  - [x] 2.3 Write property tests for the SWML builders in `src/lib/swml-direct-dial.property.test.ts`
    - **Property 3: Terminal routes never dial**
    - **Property 5: Saved_Contact bridge is bounded and AI-free**
    - **Property 6: The Personal_Number is not exposed to the Caller**
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.6, 2.3, 3.1, 4.1, 5.1, 9.2, 9.3, 10.3**

  - [x] 2.4 Write unit tests for the new builders
    - Cover both caller ID modes, the 30 second timeout, the `result.failed` transfer target and the `default` hangup
    - Assert the exact notice text of `buildSeniorUnavailableSwml` and `buildLoopCallSwml`
    - Assert `TEST_CALL_MESSAGE` contains "screened" and not "forwarded"
    - _Requirements: 2.1, 2.2, 3.1, 3.2, 5.1, 6.6, 10.1_

- [x] 3. Wire the inbound route and add the unreachable route
  - [x] 3.1 Change `src/app/api/telephony/inbound/route.ts`
    - After the gate check, call `decideInboundRoute` with the stored Personal_Number, blocked numbers and saved contacts
    - `personal_number_missing`: create one CallRecord (`screeningOutcome: senior_no_answer`, `disposition: declined`, Caller number, start time) and return `buildSeniorUnavailableSwml()`
    - `loop`: create one CallRecord (`screeningOutcome: blocked`, `disposition: blocked`, Caller number) and return `buildLoopCallSwml()`
    - `saved`: create the CallRecord first, then build `unreachableUrl(record.id)` and return `buildKnownContactConnectSwml` with the caller ID chosen by `SAVED_CONTACT_CALLER_ID_MODE`; store the original Caller number, not the presented caller ID
    - `blocked` and `unknown` keep their current behavior
    - Re-read `ProtectionNumber` on every call; keep the endpoint URL, `relay_script` handler and Webhook_Token unchanged
    - Confirm in `call-display.ts` which of `screeningOutcome` or `disposition` the call-history row renders, and make sure `senior_no_answer` gets its label
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.4, 3.6, 4.1, 4.2, 4.4, 5.1, 5.2, 5.3, 7.1, 7.2, 7.3, 7.4, 7.6, 8.5, 9.1, 9.4_

  - [x] 3.2 Create `src/app/api/telephony/unreachable/route.ts`
    - `POST` only; run `verifyWebhookToken`, then `verifySignalwireSignature` when the header is present
    - Read `record` from the query and update that CallRecord only if it exists, is `connected` and `known_contact`; set `endedAt`, `screeningOutcome: senior_no_answer`, `disposition: declined`
    - Always return `buildSeniorUnavailableSwml()` as `application/json`, even when the record is missing or the database fails; log errors with `logError` and no numbers, tokens or URLs
    - Do not disclose whether the Senior is home
    - _Requirements: 3.2, 3.4, 3.5, 3.6, 8.4, 8.5_

  - [x] 3.3 Extend the inbound route tests (`route.test.ts`)
    - Cover missing Personal_Number, Loop_Call, Saved_Contact with the unreachable URL, one CallRecord per call in each branch, original Caller number stored, and a changed Personal_Number applying to the next call
    - Cover a Forwarded_Call payload handled as a Direct_Dial_Call and a hidden Caller number marked `normalizationFailed`
    - _Requirements: 1.1, 2.4, 4.1, 4.2, 4.4, 5.1, 5.2, 7.1, 7.6, 9.4, 10.1_

  - [x] 3.4 Write unit tests for the unreachable route
    - Cover 401 without the token, update only of a `known_contact` and `connected` record, harmless repeated fetch, and the notice returned when the record is missing
    - _Requirements: 3.2, 3.4, 8.4, 10.1_

- [x] 4. Reject a Personal_Number equal to the Protection_Number
  - [x] 4.1 Change `src/app/actions/personal-number.ts`
    - After normalization succeeds, load the Senior's `protectionNumber.e164Number`; if the normalized value equals it, return `{ ok: false, code: "invalid_personal_number", message: "The personal number cannot be the protection number." }` before the transaction
    - Keep the stored Personal_Number unchanged and reuse the existing error code
    - _Requirements: 4.4, 4.5, 8.1, 8.2_

  - [x] 4.2 Write property test in `src/app/actions/personal-number.property.test.ts`
    - **Property 7: A Personal_Number equal to the Protection_Number is rejected**
    - Mock Prisma as in `actions.provisioning.property.test.ts`; vary formatting (with or without `+`, spaces, dashes, parentheses) and assert no write
    - **Validates: Requirements 4.5**

- [x] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Update dashboard and wording
  - [x] 6.1 Add `personalNumberUsable` to `SeniorDetail` in `src/lib/dashboard/caregiver.ts`
    - Compute it with `isUsablePersonalNumber` from the stored value
    - Keep `maskedPersonalNumber` masked-only; do not add the raw number to the view model
    - _Requirements: 4.3, 8.3_

  - [x] 6.2 Update `src/app/(dashboard)/caregiver/page.tsx`
    - Rename the `Call forwarding` label to `Call screening` and the heading to `Call screening is not active yet`, keeping the Active and Not active values
    - Add a page-level `role="alert"` warning (existing `border-lamp bg-lamp/15` pattern, no new colors) when the Protection_Number is `active` and `personalNumberUsable` is false
    - _Requirements: 4.3, 6.4, 6.9_

  - [x] 6.3 Update `_components/protection-number-controls.tsx`
    - Label the active number `Public number`, replace the forwarding paragraph with Share_Guidance, and add the line telling the Caregiver to turn off any carrier forwarding to this number
    - State that calls are screened and then connected to the personal number
    - Keep the masked display, `Show full number` and `Copy`; fix the doc comment that mentions call forwarding; add no new props
    - Update `protection-number-controls.test.tsx` for the new text
    - _Requirements: 5.4, 6.1, 6.2, 6.3, 6.9, 7.5_

  - [x] 6.4 Update `src/app/(dashboard)/senior/page.tsx`
    - Rename the `Call forwarding` label to `Call screening`
    - Add a "Give this number to others" row with the full Protection_Number (`break-all`, existing text-size and contrast styles)
    - _Requirements: 6.5_

  - [x] 6.5 Replace forwarding wording in the privacy page and consent text
    - Edit `src/app/privacy/page.tsx` and the consent message and UI strings in `src/app/actions/consent.ts`
    - Change the withdrawal message to "Consent withdrawn. Calls to the public number are no longer connected to the senior."
    - Leave the consent record, its fields and withdrawal behavior unchanged
    - Update existing tests that assert the old text (for example `legal-pages.test.tsx`)
    - _Requirements: 6.7, 6.8_

  - [x] 6.6 Write dashboard and wording tests
    - Render the Dashboard and Senior_Dashboard and assert "turn on call forwarding" and the label "Call forwarding" are absent
    - Assert the missing-number warning shows only when `active` and unusable, Share_Guidance and the forwarding-off line render, and masked display, `Show full number` and `Copy` remain
    - Assert the withdrawal message and privacy page text
    - Update `page.test.tsx` and `page.bugcondition.test.tsx` where they assert old wording
    - _Requirements: 4.3, 5.4, 6.1, 6.2, 6.3, 6.4, 6.5, 6.8, 7.5, 10.5_

- [x] 7. Extend the Live_Test_Checklist
  - [x] 7.1 Add the real-call items to `docs/live-call-protection-checklist.md`
    - Saved_Contact reaches the Senior, with caller ID recorded for default mode and `caller` mode (fixes `SAVED_CONTACT_CALLER_ID_MODE`)
    - Unknown_Caller screened and bridged, with caller ID on the Senior_Leg
    - Senior does not answer (30 second timeout, notice, `senior_no_answer` record)
    - Senior line busy or declined (proves `result.failed` transfer and the unreachable fetch)
    - Missing Personal_Number, call from the Personal_Number, and a Senior phone that still forwards to the Protection_Number
    - Confirm `connect.result` keys `failed` and `default` behave as designed
    - _Requirements: 2.5, 10.6_

- [x] 8. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests validate universal correctness properties; telephony behavior is proven only by the real calls in task 7.1
- Verify with `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`; do not run `next build` while the dev server is running

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2", "4.1"] },
    { "id": 1, "tasks": ["1.2", "2.3", "2.4", "3.1", "3.2", "4.2"] },
    { "id": 2, "tasks": ["3.3", "3.4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6.1", "6.3", "6.4", "6.5", "7.1"] },
    { "id": 5, "tasks": ["6.2"] },
    { "id": 6, "tasks": ["6.6"] },
    { "id": 7, "tasks": ["8"] }
  ]
}
```
