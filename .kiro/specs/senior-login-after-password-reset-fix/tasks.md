# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Proxy redirects the post-sign-in Server Action POST
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the proxy intercepts `resolvePostAuthPath`
  - **Scoped PBT Approach**: Scope the property to the concrete failing case: `POST` to `/login` or `/` with a `next-action` header, a session cookie, no `scs_role` hint (and, as a second case, a stale hint of any role), with `session` query not `expired`
  - Extend the `makeRequest` helper in `src/proxy.test.ts` to accept a method and headers; add the exploration test in a new file such as `src/proxy.bugcondition.test.ts` using fast-check over path in `['/login', '/']` and hint in `[null, 'caregiver', 'partner', 'senior']`
  - Assert `proxy` returns `next` (no redirect) for every input satisfying `isBugCondition` (from Bug Condition in design)
  - Also add the sanity case from the design: with mocked Prisma and Better Auth, `resolvePostAuthPath` for a user with a `SeniorProfile` returns `/senior` (expected to pass today, rules out cause 3)
  - Run on UNFIXED code with `npx vitest --run src/proxy.bugcondition.test.ts` (or the project's `npm test` equivalent)
  - **EXPECTED OUTCOME**: Proxy assertions FAIL (this is correct - it proves the bug exists)
  - Document counterexamples found (e.g. "POST /login, next-action header, session cookie, no hint returns a redirect to /post-auth instead of next")
  - Do not run `next build` while `npm run dev` is running
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Routing outside the bug condition is unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: `GET /login` and `GET /` with a session redirect to the hint dashboard or `/post-auth`; `?session=expired` skips the bounce
  - Observe on UNFIXED code: signed-out `/senior`, `/caregiver`, `/partner` redirect to `/login?from=...`; role mismatch redirects to `/post-auth`, including for POST requests
  - Observe on UNFIXED code: `/post-auth`, `/reset-password`, `/verify` and `/api/*` are not redirected by the bounce rule
  - Write property-based tests (fast-check) over path x method x session x hint x role for all inputs where `isBugCondition` is false, asserting the observed decisions from Preservation Requirements in design; reuse the style of `proxy.redirect-preservation.property.test.ts`
  - Add a login page test (`src/app/login/page.test.tsx`) that a wrong password keeps the user on `/login` with an error and does not call `resolvePostAuthPath`
  - Add a test that `resolvePostAuthPath` still returns `/login` and clears the hint for no session or no role (keeps `src/app/actions/auth.property.test.ts` valid)
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

- [x] 3. Fix for proxy intercepting the post-sign-in Server Action

  - [x] 3.1 Implement the fix
    - In `src/proxy.ts`, add an optional fifth parameter `isNavigation = true` to `decideProxyRoute`; apply the signed-in bounce away from `/` and `/login` only when `isNavigation` is true
    - In `proxy`, compute `isNavigation = (method === "GET" || method === "HEAD") && !request.headers.has("next-action")` and pass it to `decideProxyRoute`
    - Leave the signed-out guard and role-mismatch rules unchanged; add no database or cookie writes to the proxy
    - In `src/app/login/page.tsx` `handleSignIn`, wrap `await resolvePostAuthPath()` in `try/catch`; on failure call `redirectToDashboard("/post-auth")`
    - Do not change `resolvePostAuthPath` return values, `src/lib/auth.ts`, the reset page, the Prisma schema or `session-role.ts`
    - Add unit tests: `decideProxyRoute` with `isNavigation = false` returns `next` for `/` and `/login` signed in for every hint; `proxy` treats a `next-action` header or any non-GET/HEAD method as non-navigation; `handleSignIn` navigates to `/post-auth` when `resolvePostAuthPath` rejects and to the returned path otherwise
    - Add property tests: with `isNavigation = true` the new decision equals the old decision for any path, session flag and hint; any signed-in Server Action POST to `/` or `/login` yields `next`
    - Add the integration sequence: reset a Senior's password on an in-memory Better Auth instance, sign in, then `proxy`, `resolvePostAuthPath`, `requireRole(ROLES.senior)` with a no-hint cookie jar, expecting `/senior` and no redirect; repeat for the "Forgot your password, or never chose one?" path
    - _Bug_Condition: isBugCondition(input) where input.path IN ['/login', '/'] AND input.method == 'POST' AND input.hasNextActionHeader AND input.hasSessionCookie AND input.hintRole IS NULL AND session.query != 'expired'_
    - _Expected_Behavior: proxy returns next for the Server Action POST, resolvePostAuthPath returns /senior for a Senior, login page navigates to /senior (or /post-auth if the action fails), session stays valid on later requests_
    - _Preservation: GET redirects away from / and /login, dashboard guards, role-mismatch routing through /post-auth, wrong-password rejection, token handling, no-role sign-out_
    - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

  - [x] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Post-sign-in navigation reaches the Senior dashboard
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Routing outside the bug condition is unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Also run the existing proxy suites unchanged (`src/proxy.test.ts`, `proxy.redirect-preservation.property.test.ts`)
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

- [x] 4. Checkpoint - Ensure all tests pass
  - Run `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`; do not run `next build` while `npm run dev` is running
  - Ask the user to confirm the manual runtime check with `npm run dev`: sign in as a fresh Senior, expect navigation to `/senior` and no "An unexpected response was received from the server." in the console
  - Ensure all tests pass, ask the user if questions arise.
