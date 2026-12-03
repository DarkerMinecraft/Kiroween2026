# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Caregiver session survives adding a senior, and proxy redirects use the client host
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: Scope to the concrete failing cases: (a) caregiver adds a senior with valid details; (b) a redirecting proxy request whose `request.url` host is `0.0.0.0:3000` and `Host` is `localhost:3000`
  - Session part (isBugCondition: `input.session.role = "caregiver"` AND `addSenior(input)` succeeds): mock `@/lib/auth` and `@/lib/prisma` as in `src/app/actions/auth.test.ts`; for generated valid senior details, call `createSeniorProfile` and assert `signUpEmail` is NOT called, no session is created, and no session `Set-Cookie` is emitted (cookie-store spy)
  - Host part (isHostBugCondition: proxy redirects AND `hostOf(request.url) = "0.0.0.0"`): build `NextRequest` objects for a signed-out `/caregiver` request and assert the `Location` host is `localhost:3000` and never `0.0.0.0`; also cover the no-`Host`-header case falling back to `BETTER_AUTH_URL`
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists)
  - Document counterexamples (e.g., "`signUpEmail` invoked during add-senior", "`Location` is `http://0.0.0.0:3000/login?from=%2Fcaregiver`")
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 3: Preservation** - Registration, validation and routing unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: `registerAccount` calls `signUpEmail` and signs the new user in
  - Observe on UNFIXED code: invalid senior inputs (duplicate email, taken username, weak password, no seat, cap reached) return typed errors with no writes; profile or care-link failure deletes the orphan user
  - Observe on UNFIXED code: `decideProxyRoute` output for generated `(pathname, hasSession, hintRole, searchParams)`, and the redirect path and query produced by `proxy` on non-`0.0.0.0` hosts
  - Write property-based tests (fast-check, as in `auth.property.test.ts`) asserting these observed results across the non-buggy input domain
  - Confirm existing suites are green: `auth.test.ts`, `auth.property.test.ts`, `auth.registration.property.test.ts`, `auth.register-account.test.ts`, and proxy tests
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 3. Fix for add-senior session hijack and 0.0.0.0 redirect host

  - [x] 3.1 Create the senior account without a session in `src/app/actions/auth.ts`
    - Add `createAccountWithoutSession(name, email, password, username)` used only by `createSeniorProfile`
    - Use Better Auth internals: `const ctx = await auth.$context`; `ctx.internalAdapter.createUser`, `ctx.password.hash`, `ctx.internalAdapter.linkAccount` with `providerId: "credential"`; set `username` and `displayUsername` normalized as `normalizeUsername` does today
    - Keep `createAccount` and `registerAccount` on `signUpEmail` unchanged
    - Keep the same `{ ok: false, message }` shapes, generic failure message, password-echo guard, and duplicate email/username checks; map unique-constraint failures to the existing duplicate messages
    - Keep rollback (`prisma.user.delete` on profile or care-link failure); confirm account-row cascade against `schema.prisma`
    - Fallback only if internals prove unstable: `signUpEmail` with `returnHeaders`, then restore the caller's cookie and delete the new session row
    - _Bug_Condition: isBugCondition(input) where input.session.role = "caregiver" AND addSenior(input) succeeds_
    - _Expected_Behavior: caregiver session unchanged, no senior session or cookie, senior listed on `/caregiver`_
    - _Preservation: registerAccount sign-in, validation errors, rollback, seat and care-link behavior unchanged_
    - _Requirements: 1.1, 1.2, 1.4, 2.1, 2.2, 2.4, 3.1, 3.2, 3.3, 3.4_

  - [x] 3.2 Build proxy redirect URLs from the client host in `src/proxy.ts`
    - Add `resolveRedirectOrigin(request)`: `x-forwarded-proto` + `x-forwarded-host`, else `host` header with the request protocol, else `BETTER_AUTH_URL` / `APP_BASE_URL`
    - If the resolved host is `0.0.0.0` or `[::]` and a configured base URL exists, use the base URL
    - Build the redirect with `new URL(decision.path, origin)` and apply `search` as today
    - Leave `decideProxyRoute` untouched; do not log full URLs
    - _Bug_Condition: isHostBugCondition(request) where proxy redirects AND hostOf(request.url) = "0.0.0.0"_
    - _Expected_Behavior: redirect host is the client host or configured base URL, never `0.0.0.0`_
    - _Preservation: decideProxyRoute decisions and redirect path and query unchanged_
    - _Requirements: 1.3, 2.3, 3.5_

  - [x] 3.3 Verify the caregiver add-senior flow shows the new senior
    - Confirm `addSenior` in `src/app/(dashboard)/caregiver/actions.ts` returns the senior id and runs `revalidatePath("/caregiver")`
    - Change code only if the exploration test shows the senior missing for a reason other than the session swap
    - Check whether `requireRole` or `/post-auth` build host-derived URLs; address only if tests show it
    - _Requirements: 2.2, 2.4_

  - [x] 3.4 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Caregiver session survives adding a senior, and proxy redirects use the client host
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 3.5 Verify preservation tests still pass
    - **Property 3: Preservation** - Registration, validation and routing unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Also verify a senior created without a session can sign in with the chosen username or email and password
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 4. Checkpoint - Ensure all tests pass
  - Run `npm test`, `npx tsc --noEmit` and `npx eslint src scripts`; do not run `next build` while the dev server runs
  - Ensure all tests pass, ask the user if questions arise.
