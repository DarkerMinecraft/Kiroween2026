# Add Senior Redirect Fix Bugfix Design

## Overview

Adding a senior from `/caregiver` calls `createSeniorProfile` (`src/app/actions/auth.ts`), which creates the senior's login through Better Auth `auth.api.signUpEmail`. That call signs the new user in by default, and the `nextCookies()` plugin writes the new session cookie onto the Server Action response. The caregiver's cookie is overwritten, so the next navigation to `/caregiver?senior=<id>` is handled as a senior and redirected to `/senior`.

A second, independent defect is in `src/proxy.ts`: redirects use `new URL(decision.path, request.url)`. With a server bound to `0.0.0.0`, `request.url` has that host, so the browser is sent to `0.0.0.0:3000`.

Fix strategy:

1. Create the senior's account without creating a session. The caregiver cookie is never touched. The public registration path (`registerAccount`) keeps today's sign-in behavior.
2. Build proxy redirect URLs from the host the client used, falling back to the configured public base URL, never from a `0.0.0.0` host.

## Glossary

- **Bug_Condition (C)**: A signed-in caregiver successfully adds a senior.
- **Property (P)**: After the action, the caregiver's session is unchanged, the user stays on `/caregiver`, and the new senior is listed.
- **Preservation**: Public registration sign-in, senior sign-in, validation errors, rollback, seat and care-link behavior, and proxy role routing stay as they are.
- **createAccount**: Helper in `src/app/actions/auth.ts` that wraps `auth.api.signUpEmail`; used by both `registerAccount` and `createSeniorProfile`.
- **createSeniorProfile**: Exported in `src/app/actions/auth.ts` (account and `SeniorProfile`) and wrapped by `src/app/actions/care-links.ts` (adds the care link).
- **nextCookies**: Better Auth plugin in `src/lib/auth.ts` that copies `Set-Cookie` headers from `auth.api.*` calls onto the Next.js response.
- **decideProxyRoute / proxy**: Pure routing decision and the request handler in `src/proxy.ts`.

## Bug Details

### Bug Condition

The bug manifests whenever `createSeniorProfile` reaches `createAccount` for a caregiver-initiated add. `signUpEmail` returns a session and `Set-Cookie`, and `nextCookies` applies it to the response. The host defect manifests on any proxy redirect when `request.url` has host `0.0.0.0`.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type AddSeniorRequest (caregiver session + valid senior details)
  OUTPUT: boolean

  RETURN input.session.role = "caregiver"
         AND addSenior(input) succeeds
END FUNCTION

FUNCTION isHostBugCondition(request)
  INPUT: request of type NextRequest
  OUTPUT: boolean

  RETURN proxy(request) is a redirect
         AND hostOf(request.url) = "0.0.0.0"
END FUNCTION
```

### Examples

- Caregiver adds senior with username `mabel1` and a valid password. Expected: stay on `/caregiver?senior=<id>` with `mabel1` listed. Actual: cookie becomes the senior's, browser lands on `0.0.0.0:3000/senior`.
- Caregiver adds a senior with a duplicate username. Expected and actual: typed `username` error, no records, session unchanged (not buggy; preserved).
- New caregiver registers on `/register`. Expected and actual: signed in as the new caregiver (preserved).
- Signed-out user opens `/caregiver` on a `0.0.0.0` bind, reached as `localhost:3000`. Expected: redirect to `http://localhost:3000/login?from=/caregiver`. Actual: `http://0.0.0.0:3000/login?...`.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- `registerAccount` (caregiver or partner) creates the account and signs the user in.
- A senior signing in with their own credentials gets a session and goes to `/senior`.
- Senior creation still yields one user, one `SeniorProfile`, an active care link, and a paid seat; the 1-50 link cap and seat check are unchanged.
- Validation, duplicate email, taken username, weak password, no seat, and cap errors return the same typed results with no partial records (including rollback of the orphan user).
- `decideProxyRoute` decisions (login redirect, signed-in bounce from `/` and `/login`, role mismatch to `/post-auth`) are unchanged. Only URL construction changes.

**Scope:**
All inputs outside "caregiver adds a senior" and "proxy builds a redirect URL" are unaffected, including public registration, sign-in, sign-out, and non-redirect proxy passes.

## Hypothesized Root Cause

1. **Default auto sign-in in `signUpEmail` (confirmed by code reading)**: `createAccount` calls `auth.api.signUpEmail`, which creates a session. `nextCookies()` is last in the plugin list, so the cookie is written to the action response. `createSeniorProfile` reuses the same helper as registration.
2. **Redirect host from `request.url` (confirmed)**: `proxy` uses `request.url` as the base. Under a `0.0.0.0` bind that base host is the bind address.
3. **Dashboard guard (to verify)**: `requireRole` or the `/post-auth` resolver may also use a host-derived URL. This is not in scope unless the exploration tests show it.

## Correctness Properties

Property 1: Bug Condition - Caregiver session survives adding a senior

_For any_ add-senior request from a signed-in caregiver with valid details (isBugCondition returns true), the fixed `createSeniorProfile` SHALL create the senior account, profile and care link without creating a session or setting any session cookie for the senior, leaving the caregiver's session cookie unchanged, so the caregiver remains on `/caregiver` and the new senior appears in the dashboard list.

**Validates: Requirements 2.1, 2.2, 2.4**

Property 2: Bug Condition - Proxy redirects use the client host

_For any_ proxied request that produces a redirect (isHostBugCondition returns true), the fixed `proxy` SHALL build the redirect URL from the `X-Forwarded-Host` or `Host` header when present, else from the configured public base URL, and SHALL NOT use `0.0.0.0` as the redirect host.

**Validates: Requirements 2.3**

Property 3: Preservation - Registration, validation and routing unchanged

_For any_ input where the bug condition does NOT hold, the fixed code SHALL produce the same result as the original: `registerAccount` still signs the new user in, validation and rollback results for senior creation are identical, `decideProxyRoute` returns identical decisions, and the redirect path and query are identical (only the origin differs when the original origin was `0.0.0.0`).

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `src/app/actions/auth.ts`

**Function**: `createAccount`, `createSeniorProfile`

**Specific Changes**:
1. **Add a no-session creation path**: Add `createAccountWithoutSession(name, email, password, username)` used only by `createSeniorProfile`. It creates the `user` and credential `account` rows through Better Auth's internal context (`const ctx = await auth.$context`; `ctx.internalAdapter.createUser`, `ctx.password.hash`, `ctx.internalAdapter.linkAccount` with `providerId: "credential"`). No session is created and no `Set-Cookie` is emitted, so `nextCookies` has nothing to apply. Set `username` and `displayUsername` the same way the username plugin would, normalized as `normalizeUsername` does today.
2. **Keep `createAccount` for registration**: `registerAccount` continues to call `signUpEmail` unchanged (3.1).
3. **Keep error mapping**: Return the same `{ ok: false, message }` shapes, the generic failure message for non-`APIError` errors, and the password-echo guard. Duplicate email and username checks stay in `createSeniorProfile` before creation. A unique-constraint failure maps to the existing duplicate messages.
4. **Keep rollback**: The existing `prisma.user.delete` on profile or care-link failure still removes the orphan user (its account row cascades or is deleted with it; confirm against `schema.prisma`).
5. **Fallback if internals prove unstable**: Call `signUpEmail` with `returnHeaders` and then restore the caller's original session cookie and delete the new session row. This is less preferred because the cookie is briefly overwritten and it needs the cookie store.

**File**: `src/proxy.ts`

**Function**: `proxy`

**Specific Changes**:
1. **Add `resolveRedirectOrigin(request)`**: Use `x-forwarded-proto` + `x-forwarded-host` if present, else the `host` header with the request protocol, else `BETTER_AUTH_URL` / `APP_BASE_URL`. If the resulting host is `0.0.0.0` (or `[::]`) and a configured base URL exists, use the base URL.
2. **Build the URL from that origin**: `new URL(decision.path, origin)`, then apply `search` as today.
3. **Keep `decideProxyRoute` untouched**: It stays pure; only the URL building changes.
4. **Do not log full URLs**: No URL with tokens is logged.

**File**: `src/app/(dashboard)/caregiver/actions.ts` and the add-senior client component (verify only)

1. Confirm `addSenior` returns the senior id and `revalidatePath("/caregiver")` runs, so `router.push("/caregiver?senior=<id>")` renders the list with the new senior. Change code only if the exploration test shows the new senior is missing for a reason other than the session swap.

After the fix, ask the user to restart `npm run dev` only if the Prisma schema changes (none is planned).

## Testing Strategy

### Validation Approach

First surface counterexamples on unfixed code, then verify the fix and preservation. Test runner is `npm test`; check types and lint with `npx tsc --noEmit` and `npx eslint src scripts`. Do not run `next build` while the dev server runs. Tests use fake values only.

### Exploratory Bug Condition Checking

**Goal**: Confirm the session swap and the host defect before fixing.

**Test Plan**: Mock `@/lib/auth` and `@/lib/prisma` as in `src/app/actions/auth.test.ts`. For the proxy, build `NextRequest` objects with `request.url` host `0.0.0.0`.

**Test Cases**:
1. **No-session account creation**: Call `createSeniorProfile`; assert `signUpEmail` is not called and no session is created (fails on unfixed code, which calls `signUpEmail`).
2. **Cookie untouched**: With a cookie-store spy, assert no `Set-Cookie` for the session after `addSenior` (fails on unfixed code with the real plugin or a faithful mock).
3. **Redirect host**: Signed-out request to `/caregiver` with `request.url` on `0.0.0.0:3000` and `Host: localhost:3000`; assert the `Location` host is `localhost:3000` (fails on unfixed code).
4. **Edge, no Host header**: Falls back to `BETTER_AUTH_URL` (may fail on unfixed code).

**Expected Counterexamples**:
- `signUpEmail` is invoked during add-senior, producing a session for the senior.
- `Location` header is `http://0.0.0.0:3000/login?from=%2Fcaregiver`.
- Possible causes: shared `createAccount` helper, default auto sign-in, `request.url` as URL base.

### Fix Checking

**Goal**: For all add-senior requests by a caregiver, the session is unchanged and the senior is listed; for all proxy redirects, the host is the client host.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := addSenior'(input)
  ASSERT result.ok = true
  ASSERT sessionAfter(input).userId = input.session.userId
  ASSERT sessionAfter(input).role = "caregiver"
  ASSERT result.seniorId IN dashboardSeniorList(input.session.userId)
END FOR

FOR ALL request WHERE isHostBugCondition(request) DO
  ASSERT hostOf(proxy'(request).location) != "0.0.0.0"
END FOR
```

### Preservation Checking

**Goal**: Behavior for non-buggy inputs is identical.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT originalFunction(input) = fixedFunction(input)
END FOR
```

**Testing Approach**: Property-based tests (fast-check, already used in `auth.property.test.ts`) generate many inputs across the unchanged domain.

**Test Plan**: Observe results on unfixed code, then keep the existing suites green: `auth.test.ts`, `auth.property.test.ts`, `auth.registration.property.test.ts`, `auth.register-account.test.ts`, and proxy tests.

**Test Cases**:
1. **Registration sign-in**: `registerAccount` still calls `signUpEmail` and signs the user in.
2. **Validation and rollback**: Generated invalid senior inputs return the same typed errors with no writes; profile or care-link failure deletes the orphan user.
3. **Routing decisions**: Generated `(pathname, hasSession, hintRole, searchParams)` give the same `decideProxyRoute` result; redirect path and query match the original apart from origin.
4. **Senior sign-in**: A senior created without a session can sign in with the chosen username or email and password (password hash is verifiable by Better Auth).

### Unit Tests

- `createSeniorProfile` creates user, credential account and profile, and never calls `signUpEmail` or creates a session.
- Duplicate email, taken username, weak password map to the existing typed errors.
- `resolveRedirectOrigin` precedence: forwarded headers, `Host`, configured base URL, `0.0.0.0` rejection.

### Property-Based Tests

- For random valid senior details, no session is created and the caregiver id is unchanged.
- For random hosts, ports and paths, redirect origin never has host `0.0.0.0` and the path and query match `decideProxyRoute`.
- For random non-buggy inputs, `decideProxyRoute` output equals the original.

### Integration Tests

- Caregiver signs in, adds a senior, and the next request to `/caregiver?senior=<id>` renders the dashboard with the new senior (no redirect to `/senior`).
- The created senior signs in separately and reaches `/senior`.
- Run the dev server bound to `0.0.0.0` and open it via `localhost`; a signed-out visit to `/caregiver` redirects to a `localhost` login URL.
