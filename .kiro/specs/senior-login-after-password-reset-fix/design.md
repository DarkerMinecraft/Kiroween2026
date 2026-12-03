# Senior Login After Password Reset Bugfix Design

## Overview

A Senior who chose a password on `/reset-password` signs in on `/login`. The "Signed in" toast appears, but the Senior never reaches `/senior` and ends up on `/login`. The Senior cannot use Mabel.

Reading the code against the installed Better Auth 1.7.18 and Next.js 16.4.5 rules out the password reset, the Prisma adapter, `getActualRole` and stale cookies. It points at one interaction instead: the login page calls the server action `resolvePostAuthPath` right after `signIn.email` succeeds, and that action is a `POST /login` while the browser already holds the new session cookie. `src/proxy.ts` sees "signed in, on `/login`" and redirects that POST before the action runs. A Senior's first sign-in has no `scs_role` hint cookie, so the redirect target is `/post-auth`, a GET-only route handler. The action fails and the page never navigates to `/senior`.

The fix keeps the proxy from redirecting non-navigation requests (Server Action POSTs) away from `/login` and `/`. It also adds a client fallback so a failed `resolvePostAuthPath` still lands the user on `/post-auth`, which resolves the role from the database.

Confidence: the proxy decision is certain from the code. The runtime result of a 307 redirect on a Server Action POST (405 from `/post-auth`, then Next's "unexpected response" error) is inferred from `server-action-reducer.js` and has not been run, because a reproduction needs the live database and `.env`. The exploratory tests below confirm or refute it. See "Hypothesized Root Cause" for what was ruled out.

## Glossary

- **Bug_Condition (C)**: A sign-in on `/login` whose follow-up `resolvePostAuthPath` Server Action reaches the proxy with a session cookie present and no usable `scs_role` hint.
- **Property (P)**: After such a sign-in the Senior's browser navigates to `/senior` and stays signed in.
- **Preservation**: Behavior for requests that are not Server Action POSTs to `/login` or `/`, and for wrong-password, token, role-mismatch and no-role cases, must not change.
- **resolvePostAuthPath**: Server Action in `src/app/actions/auth.ts` that resolves the role from the database, writes the `scs_role` hint and returns the dashboard path. Returns `/login` when the state is not `ok`.
- **decideProxyRoute / proxy**: Pure routing decision and Next.js proxy in `src/proxy.ts`. Reads only cookies, never the database.
- **scs_role hint**: Advisory cookie (`ROLE_HINT_COOKIE`) the proxy uses to choose a dashboard. Cleared on sign-out, written by `resolvePostAuthPath` and `/post-auth`. Never used for authorization.
- **Server Action request**: A `POST` to the current page URL with a `Next-Action` header, sent by `fetch` from the client.
- **Navigation request**: A browser `GET` (or `HEAD`) for a page.

## Bug Details

### Bug Condition

`handleSignIn` in `src/app/login/page.tsx` runs `signIn.email(...)`, which sets the session cookie, then `await resolvePostAuthPath()`. Next sends that call as `POST /login` with a `Next-Action` header. The proxy runs on that request. `decideProxyRoute("/login", hasSession = true, hint = null, ...)` returns `redirect /post-auth` because the path is in `SIGNED_IN_REDIRECT_PATHS` and `session` is not `expired`. `NextResponse.redirect` defaults to 307, so `fetch` repeats the POST against `/post-auth`. `src/app/post-auth/route.ts` exports only `GET`, so the response is not an RSC payload. `fetchServerAction` then throws "An unexpected response was received from the server."

`registerAccount` is also a Server Action on `/login`, but no session exists when it runs, so the proxy does not redirect it. That is why sign-up works.

A Senior always has no hint on first sign-in. A Caregiver or Partner who signed up and kept the hint cookie (7 days) is redirected to `/caregiver` or `/partner` instead. Those are page routes that accept the Server Action POST, so the action still runs.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type SignInAttempt
         { path, method, hasNextActionHeader, hasSessionCookie, hintRole }
  OUTPUT: boolean

  RETURN input.path IN ['/login', '/']
         AND input.method == 'POST'
         AND input.hasNextActionHeader
         AND input.hasSessionCookie
         AND input.hintRole IS NULL            // proxy target becomes /post-auth
         AND input.session.query != 'expired'
END FUNCTION
```

### Examples

- Senior chose a password, opens `/login`, signs in with email and new password. Expected: toast, then `/senior`. Actual: toast, then the page stays on `/login` with a disabled button. A reload or later visit goes through `/post-auth`, which is why the Senior can never see the failure as a clear error.
- Same as above after the Senior used "Forgot your password, or never chose one?" (requirement 1.2). Same result, since the reset flow is not involved.
- Caregiver signs out (hint cleared) and signs back in. Same failure expected. This is a latent defect for every role, and Seniors hit it first because they never have a hint.
- Caregiver signs in with a still-valid hint. Proxy redirects the POST to `/caregiver`, the action runs there and returns `/caregiver`. Works, by luck.
- Edge: `GET /login` with a session cookie. Must still redirect to the dashboard or `/post-auth`.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Wrong password or old placeholder password on `/login` is rejected and the user stays on `/login` with an error (3.1).
- Missing, used or expired reset tokens are refused and offer a new link without revealing account existence (3.2).
- A valid reset marks the email verified, spends the token and never exposes the token or link (3.3).
- Caregivers and Partners land on their dashboard or `/verify` (3.4).
- Caregiver adding a Senior creates no session and keeps the Caregiver's session (3.5).
- Senior password change on `/senior` keeps the current session and signs out other sessions (3.6).
- Signed-out requests to `/senior`, `/caregiver`, `/partner` go to `/login` (3.7).
- Accounts with no role are signed out at `/post-auth` and sent to `/login?error=no_role` (3.8).
- Role mismatch goes through `/post-auth`, with the role read from the database, never from the hint (3.9).

**Scope:**
All inputs that are not a Server Action POST to `/login` or `/` are unaffected. This includes:
- Browser GET navigation to `/` and `/login` while signed in.
- Any request to `/caregiver`, `/senior`, `/partner` (signed out, role mismatch).
- `/post-auth`, `/reset-password`, `/verify`, `/api/*`.

## Hypothesized Root Cause

1. **Proxy intercepts the post-sign-in Server Action (leading cause)**: `proxy()` does not distinguish navigation from Server Action requests, so the signed-in bounce rule fires on `POST /login` and redirects it to a GET-only route.
   - `src/proxy.ts`: `decideProxyRoute` rule 2 has no method or `Next-Action` check.
   - `src/app/post-auth/route.ts` exports only `GET`.
   - Explains why only first-time sign-ins (no hint) fail and why sign-up works. Confirms by test: call `proxy` with a POST, `Next-Action` header, session cookie and no hint; it returns a redirect today.

2. **Missing client fallback (contributing)**: `handleSignIn` awaits `resolvePostAuthPath()` with no `try/catch`. Any rejection leaves `loading = true` and no navigation.

3. **No-role account (secondary, not the cause for a Senior created by `createSeniorProfile`)**: `resolvePostAuthPath` returns `/login` when `resolveRole` finds no profile, without signing out. This sends a role-less user to `/login`, where the proxy sends them to `/post-auth` and then `/login?error=no_role`. Seniors get a `SeniorProfile` in the same transaction as creation, and failure deletes the user, so this should not occur. Checked by test below.

**Ruled out by reading the code:**
- *Password reset and Prisma adapter*: `resetPassword` in Better Auth 1.7.18 consumes the token, updates the credential account and leaves sessions alone (`revokeSessionsOnPasswordReset` is not set). `onPasswordReset` only sets `emailVerified`. `signInEmail` needs a credential account with `accountId == user.id`, which `createAccountWithoutSession` sets.
- *getSession / getActualRole*: no cookie cache is enabled, and the code path is identical for all roles. `resolveRole` and `checkVerificationGate` (Seniors are exempt) do not depend on the reset.
- *Stale cookies*: the sign-in replaces the session cookie, and `resolvePostAuthPath` overwrites the hint. A stale hint only changes the redirect target of the POST, as in cause 1.
- *requireRole on `/senior`*: not reached, because the browser never navigates there.

## Correctness Properties

Property 1: Bug Condition - Post-sign-in navigation reaches the Senior dashboard

_For any_ sign-in attempt where the bug condition holds (isBugCondition returns true), the fixed proxy SHALL let the `resolvePostAuthPath` Server Action request through (`next`), the action SHALL return `/senior` for a Senior, and the login page SHALL navigate to `/senior`, where the Senior stays signed in on later requests. If the action still fails, the login page SHALL navigate to `/post-auth`.

**Validates: Requirements 2.1, 2.2, 2.3**

Property 2: Preservation - Routing outside the bug condition is unchanged

_For any_ input where the bug condition does NOT hold (isBugCondition returns false), the fixed proxy and login flow SHALL produce the same result as the original, preserving GET redirects away from `/` and `/login`, dashboard guards, role-mismatch routing through `/post-auth`, wrong-password rejection, token handling and the no-role sign-out.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `src/proxy.ts`

**Function**: `decideProxyRoute`, `proxy`

**Specific Changes**:
1. **Detect non-navigation requests**: in `proxy`, compute `isNavigation = (method === "GET" || method === "HEAD") && !request.headers.has("next-action")`.
2. **Gate only the signed-in bounce**: add an optional fifth parameter `isNavigation = true` to `decideProxyRoute`. The rule that redirects signed-in users away from `/` and `/login` applies only when `isNavigation` is true. The signed-out guard and role-mismatch rules stay as they are, so existing tests and callers compile unchanged.
3. **Keep the proxy decision pure**: no database or cookie writes added.

**File**: `src/app/login/page.tsx`

**Function**: `handleSignIn`

**Specific Changes**:
4. **Fallback on action failure**: wrap `resolvePostAuthPath()` in `try/catch`; on failure call `redirectToDashboard("/post-auth")`. `/post-auth` is a GET that reads the role from the database, writes the hint and redirects.
5. **No change to `resolvePostAuthPath` return values**: `/login` for a missing session or role stays, which keeps `src/app/actions/auth.property.test.ts` valid.

No change to `src/lib/auth.ts`, the reset page, Prisma schema or `session-role.ts`.

## Testing Strategy

### Validation Approach

First surface counterexamples on the unfixed code to confirm or refute the proxy cause, then check the fix and preservation. Tests use fake emails and phone numbers. Do not run `next build` while `npm run dev` is running; use `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`.

### Exploratory Bug Condition Checking

**Goal**: Show that the proxy redirects the post-sign-in Server Action and find the runtime failure mode. If a test refutes this, re-hypothesize (next candidate: cause 3, then a live trace with the Prisma adapter).

**Test Plan**: Extend the `makeRequest` helper in `src/proxy.test.ts` to accept a method and headers. Run on UNFIXED code.

**Test Cases**:
1. **First sign-in POST**: `POST /login`, `next-action` header, session cookie, no hint. Expect `next`; unfixed code returns a redirect to `/post-auth` (will fail on unfixed code).
2. **Stale hint POST**: same with `scs_role=caregiver`. Unfixed code redirects to `/caregiver` (will fail on unfixed code).
3. **POST to `/`**: same as case 1 on `/` (will fail on unfixed code).
4. **Senior profile present**: with mocked Prisma and Better Auth, `resolvePostAuthPath` for a user with a `SeniorProfile` returns `/senior`. This should pass today and rules out cause 3.
5. **Manual runtime check (user, not automated)**: with `npm run dev`, sign in as a fresh Senior and read the browser console for "An unexpected response was received from the server." This confirms the 405 chain.

**Expected Counterexamples**:
- Proxy returns a redirect for a `POST /login` carrying a `Next-Action` header.
- Possible causes: missing method check, missing `next-action` check, GET-only `/post-auth`.

### Fix Checking

**Goal**: For all inputs where the bug condition holds, the fixed code reaches `/senior` (or `/post-auth` on action failure).

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  decision := decideProxyRoute_fixed(input.path, true, input.hintRole, params, false)
  ASSERT decision.type == "next"
  ASSERT resolvePostAuthPath_result == "/senior" WHEN role == senior
END FOR
```

### Preservation Checking

**Goal**: For all inputs where the bug condition does not hold, the fixed proxy returns the same decision as the original.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT decideProxyRoute_original(input) = decideProxyRoute_fixed(input)
END FOR
```

**Testing Approach**: Property-based testing, because the input space is path x method x session x hint x role, and the existing fast-check suites (`proxy.redirect-preservation.property.test.ts`) already cover it.

**Test Plan**: Run the existing proxy suites unchanged on the fixed code, then add properties.

**Test Cases**:
1. **GET bounce preserved**: for `GET` on `/` or `/login` with a session, result is the hint dashboard or `/post-auth`, and `?session=expired` still skips it.
2. **Guards preserved**: signed-out `/senior`, `/caregiver`, `/partner` still redirect to `/login?from=...`; role mismatch still goes to `/post-auth`, including for POST requests.
3. **Login errors preserved**: wrong password keeps the user on `/login` with the error toast and no call to `resolvePostAuthPath`.

### Unit Tests

- `decideProxyRoute` with `isNavigation = false` returns `next` for `/` and `/login` when signed in, for every hint value.
- `proxy` treats a request with a `next-action` header, or any non-GET/HEAD method, as non-navigation.
- `handleSignIn` navigates to `/post-auth` when `resolvePostAuthPath` rejects, and to the returned path otherwise (`src/app/login/page.test.tsx`).
- `resolvePostAuthPath` still returns `/login` and clears the hint for no session or no role.

### Property-Based Tests

- For any path, session flag and hint, with `isNavigation = true` the new decision equals the old decision.
- For any hint and any signed-in Server Action POST to `/` or `/login`, the decision is `next`.
- For any role, `dashboardPathForRole(resolveRole(...))` and the hint agree after `resolvePostAuthPath`.

### Integration Tests

- Reset a Senior's password through the reset route handler on an in-memory Better Auth instance, sign in, then run `proxy` then `resolvePostAuthPath` then `requireRole(ROLES.senior)` in sequence with a first-time (no hint) cookie jar. Expect `/senior` and no redirect.
- Same sequence from the "Forgot your password, or never chose one?" path (requirement 1.2).
- Senior changes password on `/senior` with `revokeOtherSessions`: current session stays valid (3.6).
