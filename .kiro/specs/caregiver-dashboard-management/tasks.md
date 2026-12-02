# Implementation Plan: Caregiver Dashboard Management

## Overview

Implementation language is TypeScript (Next.js App Router, Prisma, Vitest, fast-check), as used in the design. Work proceeds bottom-up: schema and constants, pure libraries, Server Actions, the Stripe setup script, then the dashboard UIs, with each step wired into the previous ones.

Workspace rules that apply to every task:
- Never open or read `.env` or `.env.production`. Read `.env.example` only. Tests use fake phone numbers, keys and ids.
- Never run `next build` while `npm run dev` runs. Verify with `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`.
- Prisma schema changes need a migration, and the user must be told to restart `npm run dev` afterwards.
- Use arrow-function consts with named exports, interfaces over types, and constant maps instead of enums.

## Tasks

- [x] 1. Add data models, migration and constants
  - [x] 1.1 Update the Prisma schema and add a migration
    - In `prisma/schema.prisma` add `CaregiverContactNumber` and `SeniorPreferences` models as in the design, with the relations `contactNumbers` on `CaregiverProfile` and `preferences` on `SeniorProfile`
    - Add `personalNumber String?`, `lastTestCallAt DateTime?` and `lastTestAlertAt DateTime?` to `SeniorProfile`
    - Add a migration folder under `prisma/migrations/` that also backfills `SeniorProfile.personalNumber` from existing `ProtectionNumber.personalNumber` values
    - Run `npx prisma generate`, and record in the final task summary that the user must restart `npm run dev`
    - _Requirements: 2.1, 6.1, 10.4, 13.9_

  - [x] 1.2 Add constants
    - In `src/lib/constants.ts` add `TEXT_SIZES`, `CONTRAST_MODES`, `SENIOR_STATUSES` as `as const` maps, plus limits (max 5 contact numbers, label max 50, display name max 50, 60-second test cooldown)
    - _Requirements: 6.1, 6.2, 8.2, 10.4_

- [x] 2. Implement pure libraries
  - [x] 2.1 Implement `src/lib/env-file.ts`
    - `applyEnvUpdates(content, updates)` replaces an existing `KEY=` value line in place, keeps all other lines, and appends missing keys on new lines
    - `writeEnvFileAtomic(path, updates)` writes a temp file in the same directory and renames it, skips and reports a missing file, and never logs file contents
    - _Requirements: 12.3, 12.4, 12.5, 12.10, 12.11_

  - [x] 2.2 Write property test for Env_File round trip
    - **Property 18: Env_File updates round-trip**
    - **Validates: Requirements 12.7, 13.4**

  - [x] 2.3 Write property test for Env_File idempotence
    - **Property 19: Env_File updates are idempotent**
    - **Validates: Requirements 12.8, 13.4**

  - [x] 2.4 Implement `src/lib/escalation.ts`
    - Pure `resolveEscalationTarget(primaryFamilyContact, candidates)` with the precedence from Requirement 7
    - `loadEscalationTarget(seniorId)` reads the Primary_Family_Contact and the primary contact numbers of actively linked Caregivers, ordered by Care_Link creation
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [x] 2.5 Write property test for Escalation_Target resolution
    - **Property 13: The resolved Escalation_Target follows the defined precedence exactly**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 13.2**

  - [x] 2.6 Implement dashboard derivation modules
    - `src/lib/dashboard/setup-checklist.ts` (`deriveSetupChecklist`)
    - `src/lib/dashboard/forwarding-conditions.ts` (`deriveUnmetConditions`, consistent with `isForwardingActive`)
    - `src/lib/dashboard/senior-status.ts` (`deriveSeniorStatus`)
    - `maskPhoneNumber` helper, reusing an existing one if the codebase already has it
    - _Requirements: 2.6, 4.2, 5.1, 7.8, 8.1, 8.2_

  - [x] 2.7 Write property test for phone masking
    - **Property 4: Masking never reveals more than the last 4 digits**
    - **Validates: Requirements 2.6, 7.8**

  - [x] 2.8 Write property test for unmet Forwarding_Gate conditions
    - **Property 6: The unmet Forwarding_Gate conditions listed are exactly the gate's false sub-conditions**
    - **Validates: Requirements 4.2**

  - [x] 2.9 Write property test for Setup_Checklist
    - **Property 8: The Setup_Checklist's Done/To-do marking always matches its defining predicate**
    - **Validates: Requirements 5.1**

  - [x] 2.10 Write property test for Senior status badge
    - **Property 14: The computed Senior status badge matches its precedence rule exactly**
    - **Validates: Requirements 8.1, 8.2**

- [x] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Implement Server Actions
  - [x] 4.1 Implement `src/app/actions/personal-number.ts`
    - `savePersonalNumber` resolves the Caregiver from the session id, calls `assertCareLink` first, normalizes with `normalizeToE164`, and updates `SeniorProfile.personalNumber` and the active `ProtectionNumber.personalNumber` in one `$transaction`
    - Revalidate `/caregiver` on success
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 9.1, 9.2, 9.4, 9.5_

  - [x] 4.2 Write property tests for Personal_Number actions
    - **Property 1: Invalid or empty Personal_Number is always rejected and nothing is stored**
    - **Property 2: Saving a valid Personal_Number stores its normalized E.164 form, and re-saving is idempotent**
    - **Property 3: Updating the Personal_Number while a Protection_Number is active keeps both copies equal**
    - **Validates: Requirements 1.4, 2.2, 2.3, 2.4**

  - [x] 4.3 Implement `src/app/actions/caregiver-contact-numbers.ts`
    - `saveCaregiverContactNumber`, `setPrimaryCaregiverContactNumber`, `removeCaregiverContactNumber`, `listCaregiverContactNumbers`
    - Cap of 5, uniqueness per Caregiver, label limit, primary clearing and oldest-remaining promotion, all inside `$transaction`
    - Scope every lookup to the session Caregiver
    - _Requirements: 6.1, 6.2, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.13, 9.1, 9.3, 9.4, 9.5_

  - [x] 4.4 Write property tests for Caregiver_Contact_Numbers
    - **Property 9: A Caregiver never ends up with more than 5 Caregiver_Contact_Numbers or more than one primary**
    - **Property 10: Setting a number primary always clears every other number's primary flag for that Caregiver**
    - **Property 11: Removing the primary number promotes the oldest remaining number, when one remains**
    - **Validates: Requirements 6.2, 6.8, 6.9, 13.3**

  - [x] 4.5 Require a Caregiver_Contact_Number before consent and subscription
    - In `src/app/actions/consent.ts` (`submitConsent`) and `src/app/actions/family-billing.ts` (`subscribeFamilyPlan`) reject with code `caregiver_number_required` when no linked Caregiver has a saved contact number
    - Update the existing tests in `consent.test.ts` and `family-billing.test.ts` for the new precondition
    - _Requirements: 6.11_

  - [x] 4.6 Write property test for the contact-number precondition
    - **Property 12: A Caregiver with no Caregiver_Contact_Number can never subscribe or record consent**
    - **Validates: Requirements 6.11**

  - [x] 4.7 Update `src/app/actions/provisioning.ts`
    - Read the saved `SeniorProfile.personalNumber` when provisioning, validate the 3-digit area code before any SignalWire call, and point the inbound handler at the live-call-protection SWML endpoint
    - Keep the failed-state behaviour (no Personal_Number on the failed record) and keep release failure leaving the number active
    - _Requirements: 3.2, 3.5, 3.6, 3.7, 3.8, 3.10_

  - [x] 4.8 Write property test for area code validation
    - **Property 5: A 3-digit numeric area code is the only area code accepted before any provider call**
    - **Validates: Requirements 3.5**

  - [x] 4.9 Add test-message SWML builders and the test-call and test-alert actions
    - Add `buildTestCallSwml` and `buildTestAlertSwml` to `src/lib/swml.ts` (the alert message must not offer to join any call)
    - Implement `src/app/actions/test-call.ts` (requires forwarding active, returns unmet conditions otherwise) and `src/app/actions/test-alert.ts` (dials the Escalation_Target)
    - Enforce the 60-second cooldown with `isWithinCooldown` and write `lastTestCallAt` / `lastTestAlertAt` only after the provider call succeeds
    - _Requirements: 4.4, 4.5, 4.6, 4.7, 7.6, 7.7, 9.2_

  - [x] 4.10 Write property test for test-action cooldown
    - **Property 7: At most one test action succeeds within any 60-second window, per Senior, per action kind**
    - **Validates: Requirements 4.6, 7.7**

  - [x] 4.11 Write property test for care-link authorization
    - **Property 15: Every new Server Action rejects any Senior with no active Care_Link to the acting Caregiver, with no write**
    - **Validates: Requirements 9.1, 9.2, 9.3**

  - [x] 4.12 Implement `src/app/actions/senior-preferences.ts`
    - `saveSeniorPreferences` resolves the Senior from the session id only, validates text size, contrast mode and display name length, and upserts `SeniorPreferences`
    - _Requirements: 10.4, 10.9, 10.10, 10.11_

  - [x] 4.13 Write property tests for Senior_Preferences
    - **Property 16: An out-of-range Senior_Preferences value is always rejected and the stored value is unchanged**
    - **Property 17: Saving one Senior's preferences never changes another Senior's stored preferences**
    - **Validates: Requirements 10.4, 10.9, 10.10**

  - [x] 4.14 Extend `createSeniorProfile` and sign-up
    - In `src/app/actions/care-links.ts` accept and store the Personal_Number (E.164, `DEFAULT_PHONE_REGION`), return field-named errors for personal number and email, keep the 50-link cap message, and create the account, Care_Link and number in one transaction
    - In `src/app/actions/auth.ts` collect one Caregiver_Contact_Number at Caregiver sign-up and store it as primary
    - Update `care-links.test.ts` and `auth.test.ts`
    - _Requirements: 1.2, 1.4, 1.5, 1.6, 1.7, 6.12_

  - [x] 4.15 Use the Escalation_Target in `placeAlertCall`
    - In `src/lib/listener-tools.ts` replace the direct `knownContact.findFirst` with `loadEscalationTarget`; when it returns `null`, place no call and record the skipped alert on the FlaggedEvent
    - Keep the at-most-one Alert_Call per Call_Session behaviour
    - _Requirements: 7.1, 7.2, 7.4, 7.5_

  - [x] 4.16 Write unit tests for the new Server Actions
    - For `personal-number`, `caregiver-contact-numbers`, `test-call`, `test-alert` and `senior-preferences`: one authorized success case and one care-link failure case each
    - Extend `listener-tools.test.ts` with a Senior who has no Primary_Family_Contact but one Caregiver_Contact_Number
    - _Requirements: 13.1, 7.2_

- [x] 5. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Stripe setup script and environment documentation
  - [x] 6.1 Implement `scripts/stripe-setup.ts` and the `stripe:setup` npm script
    - Read `STRIPE_SECRET_KEY` from `process.env`, exit naming it if missing, and require `--live` for a live-mode key
    - Resolve the Family amount (default 1499, accepted range 1499 to 1999) and the Partner amount (default 1299)
    - Reuse products and prices by lookup keys `mabel_family_monthly` and `mabel_partner_monthly`, otherwise create them
    - On a Stripe failure exit non-zero naming the step and write no Env_File
    - Write the four variables with `writeEnvFileAtomic` to `.env` for test mode and `.env.production` for live mode; print only names and ids
    - Export the core logic with an injectable Stripe client so it can be tested without network
    - Add `"stripe:setup"` to `package.json`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11, 12.2, 12.6, 12.9_

  - [x] 6.2 Add the new variables to `.env.example`
    - Add `STRIPE_FAMILY_PRICE_ID`, `STRIPE_PARTNER_PRICE_ID`, `STRIPE_FAMILY_PRICE_CENTS` and `STRIPE_PARTNER_PRICE_CENTS`, each with a one-line comment and an empty value
    - Edit `.env.example` only; do not open `.env` or `.env.production`
    - _Requirements: 12.1, 12.12_

  - [x] 6.3 Write tests for the Stripe setup script with a mocked Stripe client
    - Cover creation, lookup-key reuse, out-of-range Family amount, missing key, live key without `--live`, API failure writing nothing, and test/live file routing
    - Use fake keys and ids and make no network call
    - _Requirements: 11.3, 11.4, 11.7, 11.8, 11.10, 12.6, 13.5, 13.7_

- [x] 7. Dashboard UIs
  - [x] 7.1 Extend the Caregiver_Dashboard data loader
    - In the existing dashboard loader under `src/lib/dashboard/`, add per Senior: masked Personal_Number, Protection_Number state, forwarding state, unmet conditions, Setup_Checklist, status badge, masked Escalation_Target, plus the Caregiver's contact numbers and the Family_Plan price from `STRIPE_FAMILY_PRICE_CENTS`
    - _Requirements: 2.6, 4.1, 4.2, 5.1, 5.8, 7.8, 8.1, 8.2_

  - [x] 7.2 Build the Caregiver_Dashboard controls
    - In `src/app/(dashboard)/caregiver/` add small client components (arrow-function consts, named exports, shadcn/ui and Tailwind) for: Add senior form that keeps typed values except the password, Personal_Number edit, Get protection number with "Provisioning…" and "Try again" states, copyable Protection_Number, release with confirmation, Send test call, Send test alert, consent and withdraw, Subscribe and Cancel subscription with confirmation, Unlink senior with confirmation, and the contact-number form and list with set-primary and remove
    - Show the warning banner on every Senior detail panel when no contact number is saved, and show the Add senior form when there are no linked Seniors
    - Wire all controls to the Server Actions and show typed errors without altering displayed data on failure
    - _Requirements: 1.1, 1.3, 1.8, 2.6, 3.1, 3.3, 3.4, 3.6, 3.7, 3.9, 4.3, 4.7, 5.2, 5.3, 5.4, 5.5, 5.6, 6.3, 6.4, 6.10, 8.3, 8.4, 8.6, 9.6_

  - [x] 7.3 Redesign the Senior_Dashboard
    - In `src/app/(dashboard)/senior/` add the protection status card, the "Today" summary (received, screened, blocked, flagged in 24 hours), recent calls with plain-language outcomes and "Scam warning" labels, and show or hide sections for Known contacts and Recent calls
    - Apply stored Senior_Preferences (text size, contrast mode with at least 7:1 body text, display-name greeting) with defaults large, standard, all sections shown
    - Add the preferences form, Blocked_Numbers add and remove reusing the existing blocked-numbers action, and a "Call my caregiver" control shown only while an Escalation_Target exists
    - Keep the layout usable at 320 px, and keep the existing `error.tsx` load-failure behaviour without exposing other Seniors' data
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.8, 10.11, 10.12, 10.13, 10.14, 10.15_

  - [x] 7.4 Write render tests for both dashboards
    - Caregiver page: empty state with the Add senior form, populated state with checklist, and the no-contact-number warning banner
    - Senior page: default preferences, customized preferences, hidden sections
    - _Requirements: 13.6, 6.10, 8.6, 10.8, 10.11_

- [x] 8. Final checkpoint - Ensure all tests pass
  - Ensure `npx tsc --noEmit`, `npx eslint src scripts` and `npm test` pass. Do not run `next build`. Remind the user to restart `npm run dev` because of the Prisma schema change. Ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task references specific requirements for traceability.
- Property tests validate the 19 correctness properties from the design; unit tests cover examples and edge cases.
- `.env` and `.env.production` are written only by the Stripe setup script at the user's request, never read by tooling or tests.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.4", "2.6"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.5", "2.7", "2.8", "2.9", "2.10"] },
    { "id": 3, "tasks": ["3"] },
    { "id": 4, "tasks": ["4.1", "4.3", "4.7", "4.12"] },
    { "id": 5, "tasks": ["4.2", "4.4", "4.5", "4.8", "4.9", "4.13"] },
    { "id": 6, "tasks": ["4.6", "4.10", "4.11", "4.14", "4.15"] },
    { "id": 7, "tasks": ["4.16"] },
    { "id": 8, "tasks": ["5"] },
    { "id": 9, "tasks": ["6.1", "6.2"] },
    { "id": 10, "tasks": ["6.3", "7.1"] },
    { "id": 11, "tasks": ["7.2", "7.3"] },
    { "id": 12, "tasks": ["7.4"] },
    { "id": 13, "tasks": ["8"] }
  ]
}
```
