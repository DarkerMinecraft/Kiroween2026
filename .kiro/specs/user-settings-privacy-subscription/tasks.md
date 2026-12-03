# Implementation Plan: User Settings, Privacy and Subscription

## Overview

Implementation language: TypeScript (Next.js App Router, Prisma, Stripe, Vitest, fast-check), as used in the design. Follow the workspace rules: arrow-function named exports (default export only for Next.js file conventions), prefer server components, no `next build` while `npm run dev` runs (verify with `npx tsc --noEmit`, `npx eslint src scripts`, `npm test`), and tell the user to restart `npm run dev` after `prisma generate`. Tests use obviously fake values and never read `.env` files.

The plan builds bottom-up: schema, shared helpers, then each capability (acceptance, billing, consent, export, deletion), then the Settings UI and dashboard wiring, then legal text.

## Tasks

- [x] 1. Add schema changes and migration
  - Add `AcceptanceRecord` (unique `[userId, legalVersion]`, nullable `acceptedOnBehalfByUserId`), `AuditEvent` and `BillingRetentionRecord` models to `prisma/schema.prisma`
  - Add inverse relations on `User`; add `cancelAtPeriodEnd Boolean @default(false)` and `periodEndAt DateTime?` to `Subscription`
  - Create the migration under `prisma/migrations/` and run `prisma generate`
  - Tell the user to restart `npm run dev` after generate
  - _Requirements: 3.3, 4.3, 7.14, 8.3, 8.4, 13.4_

- [x] 2. Shared foundations
  - [x] 2.1 Add audit, legal-version and action-message helpers
    - Create `src/lib/audit.ts` (`recordAuditEvent`, `AuditAction`, optional transaction client)
    - Create `src/lib/legal-version.ts` (`ACCEPTANCE_DOCUMENT_SET`, `isCurrentLegalVersion`)
    - Create `src/lib/action-messages.ts` exporting the shared generic failure message; reuse it where `auth.ts` defines its own
    - _Requirements: 3.3, 13.2, 13.4_

  - [x] 2.2 Extract shared forwarding re-gate helper
    - Add `regateSeniorForwarding(seniorId, client?)` to `src/lib/screening.ts` using `isForwardingActive`
    - Switch the duplicated blocks in `family-billing.ts`, `consent.ts`, `billing-seats.ts` and the `/api/billing/webhook` route to the helper, keeping behavior identical
    - _Requirements: 5.2, 7.10, 9.5_

  - [x] 2.3 Add `requireAnyRole()`
    - Add the export to `src/lib/require-role.ts`: signed out redirects to `/login?from=/settings`, no role redirects to `/post-auth`, otherwise returns `{ userId, role }`
    - _Requirements: 1.1, 1.2, 1.3, 1.8_

  - [x] 2.4 Write unit tests for shared helpers
    - Test `requireAnyRole` for signed-out, no-role and each role
    - Test `recordAuditEvent` writes only user id and action
    - Test the re-gate helper preserves existing forwarding outcomes
    - _Requirements: 1.2, 1.3, 13.4_

- [x] 3. Legal acceptance
  - [x] 3.1 Implement acceptance actions
    - Create `src/app/actions/acceptance.ts` with `getMyAcceptanceStatus` and `acceptCurrentLegalVersion` (idempotent upsert on `[userId, legalVersion]`, audit event `acceptance_recorded`, session-derived user)
    - Report `acceptedOnUsersBehalf` for Seniors
    - _Requirements: 3.3, 3.4, 3.6, 3.7, 3.8, 4.3, 4.4, 13.1, 13.4_

  - [x] 3.2 Record acceptance at registration and Senior creation
    - In `registerAccount` (`src/app/actions/auth.ts`) create an `AcceptanceRecord` inside the existing profile transaction so failure rolls back with the generic message
    - In `createSeniorProfile` create the record in both transaction branches with `acceptedOnBehalfByUserId` set to the Caregiver
    - _Requirements: 3.1, 3.2, 3.9_

  - [x] 3.3 Write property tests for acceptance
    - **Property 1: Re-submitting acceptance for the same version is idempotent**
    - **Property 2: Acceptance records are append-only across version changes**
    - **Property 3: Current-acceptance detection matches the live Legal_Version exactly**
    - **Validates: Requirements 3.3, 3.6, 3.8, 4.1, 4.3**

  - [x] 3.4 Write unit tests for acceptance
    - Cover no record, current, stale, and on-behalf-of display
    - Cover registration rollback when the acceptance write fails, extending the existing register-account test pattern
    - _Requirements: 3.1, 3.2, 3.9, 4.4_

- [x] 4. Subscription billing: overview, cancel, resume, portal
  - [x] 4.1 Extend the Stripe wrapper
    - Add `scheduleCancelAtPeriodEnd` (returns period end from the first subscription item), `resumeScheduledCancellation` and `createBillingPortalSession` to `src/lib/stripe.ts` using the existing `BillingError` wrapping
    - _Requirements: 9.3, 10.2, 11.2, 11.3_

  - [x] 4.2 Reconcile new subscription fields in the webhook
    - Update `/api/billing/webhook` so subscription update events set `cancelAtPeriodEnd` and `periodEndAt`, and `customer.subscription.deleted` sets state to canceled and re-gates forwarding
    - _Requirements: 9.4, 9.5_

  - [x] 4.3 Implement `settings-billing.ts` actions
    - Create `src/app/actions/settings-billing.ts` with `listMySubscriptions` (owned subscriptions only, Stripe period-end read with `periodEndUnavailable` fallback), `cancelMySubscription`, `resumeMySubscription` and `openBillingPortal`
    - Enforce ownership before any Stripe call, no-op on already canceled or scheduled, leave local data unchanged on `BillingError`
    - Write audit events and send the confirmation email best effort via `sendEmail`
    - Portal uses only the signed-in User's own Stripe customer id and returns to `/settings`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.7, 8.8, 9.1, 9.3, 9.4, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 10.2, 10.3, 10.4, 10.5, 11.1, 11.2, 11.3, 11.4, 11.5, 13.1, 13.2, 13.4_

  - [x] 4.4 Make the per-Senior cancel use the same flow
    - Refactor `cancelFamilyPlan` in `family-billing.ts` to delegate to the scheduled-cancellation path; keep immediate `cancelSubscription` only for account deletion
    - Update the Caregiver dashboard control text to reflect "ends on" behavior
    - _Requirements: 9.14_

  - [x] 4.5 Write property tests for billing
    - **Property 11: Cancellation scheduling is idempotent per subscription**
    - **Property 12: Cancellation ownership is enforced**
    - **Property 13: Cancel-then-resume returns a subscription to its prior renewal state**
    - **Property 14: A Stripe failure during cancel or resume leaves the subscription state unchanged**
    - **Validates: Requirements 9.6, 9.7, 9.9, 10.3, 10.4**

  - [x] 4.6 Write unit tests for billing actions
    - Cover happy paths, not-owner, already canceled, already scheduled, Stripe failure, prepaid seat, Partner quantity unchanged, portal success and failure
    - Mock Stripe with the injected fake client pattern from `stripe.test.ts`
    - _Requirements: 9.1, 9.6, 9.7, 9.8, 9.10, 9.11, 11.4_

- [x] 5. Senior consent from Settings
  - [x] 5.1 Add the settings consent wrapper
    - Create `src/app/actions/settings-consent.ts` that resolves the session Senior's `seniorId` server-side, calls `withdrawConsent`, re-gates forwarding, writes the `consent_withdrawn` audit event, and fails with no changes when no Consent_Record exists
    - Add a read helper for a Caregiver's read-only view of linked Seniors' consent
    - _Requirements: 5.1, 5.2, 5.4, 5.5, 5.6, 13.1, 13.4_

  - [x] 5.2 Write property tests for consent
    - **Property 4: Consent withdrawal always deactivates forwarding**
    - **Property 5: Withdrawal is rejected without a Consent_Record and changes nothing**
    - **Validates: Requirements 5.2, 5.3, 5.6**

- [x] 6. Data export
  - [x] 6.1 Implement `buildDataExport`
    - Create `src/lib/data-export.ts` with the `DataExport` interface and assembly scoped to the requesting User (Senior: own call data; Caregiver/Partner: contacts, subscriptions, linked Senior names only)
    - Exclude password hashes, session tokens, verification codes and provider credentials
    - _Requirements: 6.2, 6.3, 6.4, 6.5, 6.6, 6.7_

  - [x] 6.2 Add the export Route Handler
    - Create `src/app/api/settings/export/route.ts`: 401 when signed out, 429 with next-allowed time after 5 `data_export` audit events per hour, buffered JSON, `Content-Disposition` attachment with the date, `Cache-Control: no-store`, audit event on success, generic error without partial content on failure
    - _Requirements: 6.1, 6.8, 6.9, 6.10, 6.11, 13.2, 13.4_

  - [x] 6.3 Write property tests for export
    - **Property 6: Data export never includes excluded fields**
    - **Property 7: Data export scope matches the requesting User exactly**
    - **Property 8: Data export round-trips through JSON**
    - **Validates: Requirements 6.4, 6.5, 6.7, 6.12**

  - [x] 6.4 Write unit tests for the export route
    - Cover headers, 401, 429 with retry time, forced failure with no partial body
    - _Requirements: 6.8, 6.10, 6.11_

- [x] 7. Account deletion
  - [x] 7.1 Implement deletion actions
    - Create `src/app/actions/account-deletion.ts` with `getDeletionPreview` (orphaned Seniors, sole-owned Seniors) and `deleteMyAccount`
    - Verify `DELETE` phrase and password (Recent_Auth_Check) first; then Stripe cancellation or Protection_Number release; stop with no local changes on failure
    - Run local deletion in one transaction: deactivate Care_Links or Partner_Memberships, re-gate affected Seniors, optionally delete chosen Seniors, write `BillingRetentionRecord` rows and the `account_deleted` audit event, delete the User row
    - Clear the role hint cookie, sign out, and return success so the client redirects to the landing page with a confirmation flag
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 13.1, 13.2_

  - [x] 7.2 Write property tests for deletion
    - **Property 9: A failed account deletion leaves the account fully intact**
    - **Property 10: Successful Caregiver deletion preserves linked Seniors' own data**
    - **Validates: Requirements 7.7, 7.13, 7.17**

  - [x] 7.3 Write unit tests for deletion
    - Cover each role, wrong phrase, wrong password, `alsoDeleteSeniorIds`, preview cases, and retention rows holding no name, email or phone
    - _Requirements: 7.2, 7.3, 7.8, 7.14, 7.16_

- [x] 8. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Settings UI and dashboard wiring
  - [x] 9.1 Build client islands
    - Under `src/app/settings/_components/` add small client components using `useDashboardAction` and `ActionError`: accept button, withdraw-consent dialog, download button, delete-account dialog, cancel/keep subscription buttons, billing portal button
    - Disable the control and show a progress label while pending; show failures next to the control
    - _Requirements: 3.7, 5.2, 5.3, 5.7, 6.1, 7.1, 7.2, 9.2, 10.1, 11.1, 13.5, 13.6_

  - [x] 9.2 Build the `/settings` page
    - Create `src/app/settings/page.tsx` (server component, default export const, `force-dynamic`, no-store) using `requireAnyRole`
    - Render sections Account, Legal and consent, Your data, and Billing for Account_Holders; Senior sees who pays instead of Billing and uses saved text-size/contrast
    - Show masked phone, verification status, link counts, acceptance notice, legal links (new tab), mailto links with prefilled subject, privacy mailbox and response days, no-sale statement
    - Responsive at 375px with controls at least 44px tall
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.4, 3.5, 3.6, 4.4, 5.1, 5.5, 5.7, 7.1, 7.8, 7.16, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 12.1, 12.2, 12.3, 12.4, 13.8_

  - [x] 9.3 Add the dashboard Settings link and acceptance banner
    - Create `src/components/dashboard/settings-link.tsx` and add it beside the sign-out control on the Caregiver, Senior and Partner dashboards
    - Add an `AcceptanceBanner` using `getMyAcceptanceStatus` to each dashboard; dashboards, screening and forwarding stay unaffected
    - Show the landing-page confirmation message after account deletion
    - _Requirements: 1.4, 4.1, 4.2, 7.12_

  - [x] 9.4 Write UI tests
    - Test Senior has no Billing section, role-specific sections, acceptance notice and banner, link presence on dashboards, pending/disabled controls and inline errors
    - _Requirements: 1.4, 1.5, 4.1, 8.6, 13.5, 13.6_

- [x] 10. Align legal documents
  - [x] 10.1 Update Privacy Policy and Terms
    - Update `src/lib/legal.ts` and the `/privacy` and `/terms` pages: Settings as the way to download data, withdraw consent and delete an account; Acceptance_Record as collected data; cancellation takes effect at Period_End and refund position; billing records kept after deletion and for how long
    - Bump `LEGAL_LAST_UPDATED` in the same change and update any tests that assert it
    - _Requirements: 14.1, 14.2, 14.3, 14.4_

- [x] 11. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests validate the universal correctness properties from the design; unit tests cover examples and edge cases
- Verify with `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`; do not run `next build` while the dev server is running

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.3"] },
    { "id": 2, "tasks": ["2.2", "3.1", "4.1", "6.1"] },
    { "id": 3, "tasks": ["2.4", "3.2", "4.2", "4.3", "5.1", "6.2", "7.1"] },
    { "id": 4, "tasks": ["3.3", "3.4", "4.4", "4.5", "4.6", "5.2", "6.3", "6.4", "7.2", "7.3"] },
    { "id": 5, "tasks": ["8"] },
    { "id": 6, "tasks": ["9.1", "9.3", "10.1"] },
    { "id": 7, "tasks": ["9.2"] },
    { "id": 8, "tasks": ["9.4"] },
    { "id": 9, "tasks": ["11"] }
  ]
}
```
