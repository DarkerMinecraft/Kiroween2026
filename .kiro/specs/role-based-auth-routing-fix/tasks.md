# Implementation Plan: Role-Based Auth Routing Fix

## Overview

Fix post-auth routing, add Partner sign-up, and support username sign-in and username-only Seniors. Tasks follow the bug condition workflow: exploration test, preservation tests, fix, verification, checkpoint.

## Notes

- Verify with `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`. Do NOT run `next build` while `npm run dev` is running.
- After the Prisma schema change and `prisma generate`, the user must restart `npm run dev`. The cached Prisma client keeps the old schema until a restart.
- Never read `.env` or `.env.*` files other than `.env.example`. Tests use obviously fake values.

## Tasks

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Wrong destination, wrong role and rejected username sign-in
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: Scope the properties to concrete failing cases: signed-in `/` and `/login` with missing or stale hint, cross-role dashboard requests, username identifier, username-only Senior
  - Add `src/proxy.test.ts` / `src/lib/role-routing.property.test.ts` using Vitest and fast-check, following existing `*.property.test.ts` conventions
  - Assert a proxy file exists at `src/proxy.ts` (fails: only root `proxy.ts` exists)
  - Test that a signed-in request to `/` or `/login` with hint missing, stale or forged redirects to the dashboard of the actual role (isBugCondition: `hasSession AND path IN ['/', '/login']`)
  - Test that a Caregiver requesting `/senior` and a Senior requesting `/caregiver` end on their own dashboard, not `/` (isBugCondition: `isDashboard(path) AND roleOfPath(path) != actualRole`)
  - Test that opening `/caregiver` for a role-less account does not create a `CaregiverProfile`
  - Test that `classifyIdentifier('margaret_h')` yields a username and that `createSeniorProfile` succeeds with a username and no email
  - Test that a fresh Caregiver sign-up with a stale `senior` hint returns `/caregiver` (may pass on unfixed code; record which sign-up hypothesis holds)
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests FAIL (this is correct - it proves the bug exists)
  - Document counterexamples found (for example, "signed-in Partner with no hint on `/` is redirected to `/caregiver` or not at all")
  - Mark task complete when tests are written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Unauthenticated, own-role, API and email flows unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: unauthenticated `/caregiver`, `/senior`, `/partner` go to `/login?from=<path>`; `/` and `/login` render for visitors
  - Observe on UNFIXED code: sign-up validation order (name, email, password, phone), messages, duplicate-email check, no rows on failure, orphan rollback on profile-write failure
  - Observe on UNFIXED code: Senior creation with an email creates account, profile, personal number and Care_Link in one transaction, with the 50-link cap
  - Write property-based tests: for all protected paths without a session the redirect is `/login?from=<path>`; for all public paths without a session there is no redirect; for all paths excluded by the matcher (`/api/*`, `_next/*`, files with extensions) the proxy is not invoked; for each role on its own dashboard with any hint there is no redirect
  - Confirm existing `auth.test.ts`, `auth.property.test.ts`, `care-links.test.ts` and `authz.property.test.ts` pass and keep them as the baseline
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_

- [x] 3. Fix role-based auth routing and username sign-in

  - [x] 3.1 Add role helpers and the server-side actual-role resolver
    - In `src/lib/role-routing.ts` add `roleFromHint(value): Role | null` (null for anything not a key of `ROLES`) and `roleOfPath(path)` (covers sub-paths); stop callers relying on the `/caregiver` fallback for unknown values
    - Create `src/lib/session-role.ts` with `getActualRole()` returning `signed_out`, `no_role` or `ok` from `auth.api.getSession` and `resolveRole(userId)`, never reading the hint
    - Export `writeRoleHint` and `clearRoleHint` using existing cookie attributes (`path=/`, `sameSite=lax`, `secure` in production, 7 days)
    - _Bug_Condition: isBugCondition(input) where Navigation.hintRole != actualRole_
    - _Expected_Behavior: actualRole comes only from the database_
    - _Preservation: server-side authorization stays independent of the cookie (3.10)_
    - _Requirements: 2.4, 3.10_

  - [x] 3.2 Move the proxy to `src/proxy.ts` and add cross-role protection
    - `git mv proxy.ts src/proxy.ts`; keep the named `proxy` export and `config.matcher` that skips `/api`, `_next/*` and files with extensions
    - Extract a pure `decideProxyRoute(pathname, hasSession, hintRole, searchParams)`: unauthenticated protected path to `/login?from=`; signed-in `/` or `/login` to the hint's dashboard or `/post-auth` when no valid hint (skip when `session=expired`); signed-in protected path whose role differs from a valid hint to `/post-auth`
    - _Bug_Condition: isBugCondition(input) where hasSession AND path IN ['/', '/login'] or roleOfPath(path) != actualRole_
    - _Expected_Behavior: expectedBehavior(result) from design, Property 1_
    - _Preservation: unauthenticated redirects with `?from=` and untouched `/api/*` (3.2, 3.8)_
    - _Requirements: 2.2, 2.3, 2.5, 3.1, 3.2, 3.8_

  - [x] 3.3 Add the `/post-auth` resolver route and `requireRole` guard
    - Create `src/app/post-auth/route.ts` (`GET`): `signed_out` clears hint and redirects to `/login?session=expired`; `no_role` clears hint, signs out and redirects to `/login?error=no_role`; `ok` writes the hint and redirects to the role dashboard
    - Create `src/lib/require-role.ts` with `requireRole(required)`: signed out to `/login?session=expired`; no role or wrong role to `/post-auth`; otherwise returns `{ userId, role }`
    - Use `requireRole` in `caregiver/page.tsx`, `senior/page.tsx` and `partner/page.tsx`; remove the Partner "access required" card and the `redirect("/")` checks
    - Keep loader-level checks (`assertCareLink`, `assertPartnerMembership`)
    - _Bug_Condition: isBugCondition(input) where a signed-in user opens another role's dashboard_
    - _Expected_Behavior: redirect without loop to the dashboard of actualRole_
    - _Preservation: own-role dashboards render; `/caregiver` without `?senior=` shows only the list (3.3, 3.9, 3.10)_
    - _Requirements: 2.4, 2.5, 3.3, 3.9, 3.10_

  - [x] 3.4 Remove read-time role creation
    - Delete `ensureCaregiverRole` from `src/lib/authz.ts` and its call in `caregiver/page.tsx`
    - Replace `authz.backfill.test.ts` with a test that a role-less account is routed to sign-in and gets no profile
    - _Bug_Condition: GET render grants a role to a role-less account_
    - _Preservation: existing role-less accounts keep working through the migration backfill in 3.7 (3.4)_
    - _Requirements: 2.4, 3.4, 3.10_

  - [x] 3.5 Add role-aware sign-up, sign-out and the sign-up form
    - In `src/app/actions/auth.ts` add `registerAccount({ role, name, email, password, contactNumber? })` with `z.enum(['caregiver','partner'])` checked before any write; Partner creates `PartnerProfile`; keep shared validation, duplicate-email check and orphan rollback
    - Keep `registerCaregiver` as a wrapper over `registerAccount`
    - Make `resolvePostAuthPath` a wrapper over `getActualRole` and `writeRoleHint`, returning `/login` for `signed_out` and `no_role`
    - Add `signOutAction()` that calls `auth.api.signOut` then `clearRoleHint`, and wire it to a sign-out control on the dashboards (add one if missing)
    - In `src/app/login/page.tsx` add a Caregiver/Partner choice in sign-up mode, show the phone field for Caregiver only, and navigate to the resolved path after sign-up
    - Confirm during this task whether the Partner `BillingAccount` is created by the existing billing flow
    - _Bug_Condition: isBugCondition(input) where SignUp.role IN ['caregiver','partner']_
    - _Expected_Behavior: land on `/caregiver` or `/partner`; `senior` and unknown roles rejected with no rows (Property 2)_
    - _Preservation: validation order and messages, no rows on failure, orphan rollback (3.5, 3.6)_
    - _Requirements: 2.1, 2.4, 3.5, 3.6_

  - [x] 3.6 Add username sign-in (plugin, schema, migration)
    - In `src/lib/auth.ts` add `username({ minUsernameLength: 3, maxUsernameLength: 30, displayUsername: false, usernameValidator: (v) => /^[a-z0-9_.]+$/.test(v) })` before `nextCookies()`, which stays last
    - In `src/lib/auth-client.ts` add `usernameClient()` to `plugins`
    - Create `src/lib/sign-in-identifier.ts` with `classifyIdentifier(value)` (trim; `email` if it contains `@`, else `username`)
    - Update the login form to a single "Email or username" field calling `signIn.email` or `signIn.username`, then `resolvePostAuthPath`
    - In `prisma/schema.prisma` add `username String? @unique` to `User`
    - Hand-write `prisma/migrations/20261112000000_username_and_legacy_roles/migration.sql`: add the `username` column, the unique index, and the `INSERT ... SELECT` that backfills `caregiver_profile` for accounts with no role row
    - Run `npm run db:generate` and `npm run db:migrate`
    - **Restart `npm run dev` afterward** (cached Prisma client on `globalThis` keeps the old schema); tell the user to do this and do not run `next build`
    - _Bug_Condition: isBugCondition(input) where SignIn.identifier contains no '@'_
    - _Expected_Behavior: authenticate by username and land on the role dashboard (Property 3)_
    - _Preservation: email and password sign-in unchanged (3.4)_
    - _Requirements: 2.6, 3.4_

  - [x] 3.7 Allow Seniors created with only a username
    - Create `src/lib/placeholder-email.ts` with `placeholderEmailFor(username)` (`<username>@senior.mabel.invalid`) and `isPlaceholderEmail(email)`; reject typed addresses in that domain at public sign-up and in the Senior form
    - Make `createSeniorProfile` in `src/app/actions/auth.ts` and `src/app/actions/care-links.ts` accept `email?` and `username?` (at least one required); validate the username (3 to 30 chars, `[a-z0-9_.]`, lowercased); pre-check case-insensitive duplicates with `prisma.user.findUnique({ where: { username } })` and return `field: 'username'`
    - Keep the single transaction (account, `SeniorProfile`, personal number, Care_Link), the 50-link cap, the duplicate-email check and orphan rollback
    - In `src/lib/dashboard/caregiver.ts` replace the Senior `email` field with `contact` (username when the email is a placeholder) and update the components that render it
    - In `add-senior-form.tsx` make email optional, add a username field and a note that one of the two is required
    - _Bug_Condition: isBugCondition(input) where AddSenior.email IS NULL AND username IS NOT NULL_
    - _Expected_Behavior: Senior and Care_Link created with no user-visible email; taken or malformed usernames rejected with no rows (Property 4)_
    - _Preservation: Senior with an email behaves as before, including the 50-link cap (3.7)_
    - _Requirements: 2.7, 3.7_

  - [x] 3.8 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Correct destination, role and identifier handling
    - **IMPORTANT**: Re-run the SAME tests from task 1 - do NOT write new tests
    - The tests from task 1 encode the expected behavior
    - **EXPECTED OUTCOME**: Tests PASS (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 3.9 Verify preservation tests still pass
    - **Property 2: Preservation** - Unauthenticated, own-role, API and email flows unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Also run the existing `auth`, `care-links` and `authz` suites
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_

- [x] 4. Checkpoint - Ensure all tests pass
  - Run `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`
  - Remind the user to restart `npm run dev` after the Prisma regenerate, then manually check: Caregiver and Partner sign-up land on their dashboards, a signed-in user on `/` or `/login` is redirected, cross-role dashboard URLs redirect, a username-only Senior can sign in, and sign-out clears the hint
  - Do not run `next build` while the dev server is running; ask the user first if a production build check is needed
  - Ensure all tests pass, ask the user if questions arise.
