# Implementation Plan: Senior Phone Number Provisioning

## Overview

Implementation is in TypeScript (Next.js App Router, Prisma, fast-check, Vitest). The work reuses the existing `provisionProtectionNumber` action. It adds a staleness helper, an optional area code on `purchaseNumber`, stale/in-progress/seat/concurrency guards, an area-code fallback, release-on-configure-failure, an `after()` trigger from `addSenior`, a polling read action, and Dashboard UI changes. No schema migration is needed. All SignalWire calls are mocked in tests. Read the relevant guide in `node_modules/next/dist/docs/` before using `after()` from `next/server`.

## Tasks

- [x] 1. Add provisioning staleness helper
  - [x] 1.1 Implement `PROVISIONING_STALE_MS` and `isProvisioningStale(updatedAt, now?)`
    - Add as arrow-function named exports in `src/lib/constants.ts` or a new `src/lib/provisioning-staleness.ts`
    - Returns true only when elapsed time exceeds 5 minutes
    - _Requirements: 3.5_

  - [x] 1.2 Write property test for staleness
    - **Property 11: Staleness is a pure function of elapsed time**
    - **Validates: Requirements 3.5**

- [x] 2. Make `purchaseNumber` area code optional
  - [x] 2.1 Update `src/lib/signalwire.ts`
    - Make `PurchaseNumberParams.areaCode` optional; omit the `areacode` search filter when absent
    - Confirm `releaseNumber(signalwireId)` exists and is exported; add it if missing
    - Do not log the token, handler URL or credentials
    - _Requirements: 1.6, 2.1, 2.5, 2.7_

  - [x] 2.2 Write unit tests for `purchaseNumber` without an area code and for `releaseNumber`
    - Mock the HTTP layer and assert the query omits `areacode`
    - _Requirements: 2.1, 2.5_

- [x] 3. Harden `provisionProtectionNumber`
  - [x] 3.1 Add seat, in-progress and concurrency guards
    - Reject with `no_active_seat` when the Senior has no Paid_Seat and no active subscription, before any SignalWire call
    - Return `provisioning_in_progress` when the row is `provisioning` and not stale; treat a stale `provisioning` row like `failed`
    - Claim the row atomically (conditional update/upsert) before purchasing so concurrent calls buy at most one number
    - Keep the existing invalid-Personal_Number and already-active short-circuits; set `provisioning` before calling SignalWire
    - _Requirements: 1.2, 1.4, 1.5, 3.5, 3.6, 3.7, 6.1, 6.2_

  - [x] 3.2 Add the unrestricted-area-code fallback
    - On a "no purchasable number" `TelephonyError`, retry exactly once with `areaCode` omitted; other errors propagate
    - Use the supplied area code, else the configured default
    - _Requirements: 1.6, 2.5_

  - [x] 3.3 Release the number when configuration fails
    - In the configure catch, call `releaseNumber(purchased.signalwireId)` once; log (without secrets) and swallow a release failure
    - Record `failed` with `personalNumber` as `""` and return `telephony_error` with the provider message
    - _Requirements: 2.6, 2.7, 3.1, 6.4_

  - [x] 3.4 Add `scheduleAutomaticProvisioning`
    - Wrap `provisionProtectionNumber` in `after()` from `next/server` with try/catch that swallows non-Telephony errors
    - Export from `src/app/actions/provisioning.ts`
    - _Requirements: 1.1, 1.3_

  - [x] 3.5 Write property tests for guards and idempotence
    - **Property 2: Provisioning state is set before the SignalWire purchase call**
    - **Property 4: Invalid Personal_Number blocks the purchase and leaves state unchanged**
    - **Property 5: An existing active number is never replaced**
    - **Property 12: A fresh in-progress provisioning blocks a concurrent purchase**
    - **Property 16: A Senior without a seat or active subscription is never provisioned**
    - **Validates: Requirements 1.2, 1.4, 1.5, 3.6, 6.2**

  - [x] 3.6 Write property tests for purchase flow
    - **Property 6: Area code defaulting**
    - **Property 7: A successful purchase and configuration yields a fully populated active record**
    - **Property 8: Area-code search failure triggers exactly one unrestricted fallback search**
    - **Property 9: A configuration failure after a successful purchase releases the number**
    - **Property 10: Any SignalWire failure during provisioning yields a failed record with no Personal_Number**
    - **Validates: Requirements 1.6, 2.3, 2.5, 2.6, 3.1**

  - [x] 3.7 Write property tests for concurrency and idempotence
    - **Property 13: Concurrent provisioning purchases at most one number**
    - **Property 17: Running provisioning twice in succession is idempotent**
    - **Validates: Requirements 3.7, 7.2**

  - [x] 3.8 Write unit tests for provisioning examples
    - Success, purchase failure, configuration failure with release, existing active, invalid Personal_Number, concurrent calls
    - Trial-mode rejection message surfaced verbatim in `ActionResult.message`
    - Release does not schedule automatic provisioning
    - _Requirements: 6.3, 6.4, 7.1_

- [x] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Wire the trigger and polling action into the caregiver actions
  - [x] 5.1 Call `scheduleAutomaticProvisioning` from `addSenior`
    - In `src/app/(dashboard)/caregiver/actions.ts`, call it after `assignSeatToSenior` succeeds and before returning
    - The returned `DashboardActionResult` must not depend on the purchase
    - _Requirements: 1.1, 1.3_

  - [x] 5.2 Add `getProvisioningState({ seniorId })`
    - Authorize with `sessionUserId` and `requireLink`; return `unauthorized` otherwise
    - Return `none` when no row; map a stale `provisioning` row to `failed` via `isProvisioningStale`
    - _Requirements: 3.5, 4.6, 4.7, 5.1_

  - [x] 5.3 Write property tests for the actions
    - **Property 1: Adding a senior with a seat always schedules provisioning**
    - **Property 3: addSenior does not wait on the SignalWire purchase**
    - **Property 15: Unauthorized Caregivers can never read or act on another Senior's number**
    - **Validates: Requirements 1.1, 1.3, 4.6**

- [x] 6. Update the Dashboard read path and UI
  - [x] 6.1 Map stale `provisioning` to `failed` in the Dashboard data assembly
    - Apply `isProvisioningStale(updatedAt)` where `protectionNumber.provisioningState` is built for `page.tsx`; do not write to the database
    - Show only Protection_Numbers of linked Seniors
    - _Requirements: 3.5, 4.7_

  - [x] 6.2 Update `ProtectionNumberControls`
    - Add a "Show full number" toggle (re-masks on second click) using the existing secondary pill style
    - Failed state shows "We could not get a protection number. Please try again." and a "Try again" button
    - Provisioning state shows a setup status message, no number, and a disabled "Provisioning…" button
    - Active state shows the masked number, Copy, and call-forwarding instructions
    - Poll `getProvisioningState` every 3 seconds only while `provisioning`; call `router.refresh()` when the state changes; clear the interval on state change and unmount
    - Keep `use client` minimal; use arrow-function named exports
    - _Requirements: 2.4, 3.2, 3.3, 3.4, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3_

  - [x] 6.3 Write property test for masking
    - **Property 14: Masked rendering always shows exactly the last 4 digits**
    - **Validates: Requirements 4.1**

  - [x] 6.4 Write component tests for `ProtectionNumberControls`
    - Show/hide full number, Copy calls `navigator.clipboard.writeText` with the stored number, forwarding instructions, failed message and "Try again", provisioning status without a number
    - Fake timers: polling every 3 seconds, stops on `active`/`failed`, stops on unmount
    - _Requirements: 2.4, 3.2, 3.3, 3.4, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3_

- [x] 7. Final checkpoint - Ensure all tests pass
  - Run `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`. Do not run `next build` while the dev server is running.
  - Requirement 7.3 (a real inbound test call proves the Inbound_Handler works) is a manual check outside this plan.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests use fast-check with at least 100 iterations and mock the SignalWire client
- No Prisma schema change is needed, so no dev server restart is required for this feature

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["1.2", "2.2", "3.1"] },
    { "id": 2, "tasks": ["3.2"] },
    { "id": 3, "tasks": ["3.3"] },
    { "id": 4, "tasks": ["3.4"] },
    { "id": 5, "tasks": ["3.5", "3.6"] },
    { "id": 6, "tasks": ["3.7", "3.8"] },
    { "id": 7, "tasks": ["4"] },
    { "id": 8, "tasks": ["5.1"] },
    { "id": 9, "tasks": ["5.2", "6.1"] },
    { "id": 10, "tasks": ["5.3", "6.2"] },
    { "id": 11, "tasks": ["6.3", "6.4"] },
    { "id": 12, "tasks": ["7"] }
  ]
}
```
