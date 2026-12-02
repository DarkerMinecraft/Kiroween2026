# Role-Based Auth Routing Fix Bugfix Design

## Overview

Three related defects break role-based access in Mabel:

1. **Routing.** After sign-up or sign-in a user can land on the wrong dashboard, a signed-in user can still see `/` and `/login`, and a user can open another role's dashboard.
2. **Sign-up.** The public form can only create Caregivers. There is no Partner sign-up.
3. **Sign-in.** Sign-in accepts only an email, and a Caregiver must invent an email to add a Senior.

The fix has four parts:

- Move `proxy.ts` to `src/proxy.ts` so it runs, and give it cross-role protection.
- Make the database the only source of the actual role. The `scs_role` cookie becomes a hint that is rewritten on every sign-in and sign-up and cleared on sign-out. It never decides authorization.
- Add a server-side resolver route (`/post-auth`) and one shared dashboard guard, so every mismatch, stale hint or missing role ends at the correct dashboard (or the sign-in page) without redirect loops.
- Add the Better Auth `username` plugin, a Partner choice on sign-up, and username-only Seniors.

## Glossary

- **Bug_Condition (C)**: The set of requests and form submissions that currently produce the wrong destination, the wrong role, or a rejected sign-in. See `isBugCondition` below.
- **Property (P)**: The behavior required when C holds: the user ends on the dashboard of their actual role, or on the sign-in page when they are not signed in.
- **Preservation**: Behavior for inputs outside C that must not change (requirements 3.1 to 3.10).
- **actualRole**: The role derived from the database by `resolveRole(userId)` in `src/lib/authz.ts`, which checks which profile row (`CaregiverProfile`, `SeniorProfile`, `PartnerProfile`) the account owns. It is never read from a cookie.
- **hintRole**: The value of the `scs_role` cookie, if it is a valid role key. Advisory only. It can be missing, stale or forged.
- **Proxy**: Next.js 16's renamed middleware. It runs before a request, reads only cookies and never the database.
- **Resolver**: The new route handler `GET /post-auth` in `src/app/post-auth/route.ts`. It reads the session and `actualRole` from the database, rewrites the hint cookie, and redirects.
- **requireRole(role)**: The new server-side guard used by the three dashboard pages. It replaces the ad hoc `redirect("/")` checks.
- **Placeholder email**: A non-deliverable address of the form `<username>@senior.mabel.invalid`. It satisfies Better Auth's required, unique `User.email` for a Senior created with only a username.
- **Identifier**: The single sign-in field value. If it contains `@` it is an email. Otherwise it is a username.

## Bug Details

### Findings verified against the code

| # | Finding | Verified | Evidence |
|---|---|---|---|
| F1 | `proxy.ts` at the repo root may never run | **Confirmed** | The app lives in `src/app`. The Next.js docs in `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md` say the file goes in the project root, "or inside `src` if applicable, so that it is located at the same level as `pages` or `app`". `src/proxy.ts` and `src/middleware.ts` do not exist, and `git ls-files` lists only `proxy.ts` at the root. With a `src/` layout the root file is ignored, so none of the proxy redirects run. Unauthenticated dashboard access is currently stopped only by the page-level checks. |
| F2 | No cross-role protection | **Confirmed** | The proxy only checks that a session cookie exists. `senior/page.tsx` and `partner/page.tsx` never compare the role to the page. `loadSeniorHome` runs for any signed-in user. The Caregiver page redirects a non-Caregiver to `/`. |
| F3 | Stale `scs_role` cookie | **Confirmed** | `resolvePostAuthPath` writes the cookie for 7 days. It is cleared only when the session or role is missing. Nothing in `src` calls `signOut`; `auth-client.ts` only exports it. The proxy then trusts the cookie for `/` and `/login`. |
| F4 | Sign-up always registers a Caregiver, with no Partner option | **Confirmed** | `login/page.tsx` calls `registerCaregiver` only. `auth.ts` has no `registerPartner`. |
| F5 | Wrong-role redirects go to `/` | **Confirmed** | `caregiver/page.tsx`: `if (role !== ROLES.caregiver) redirect("/")`. The Senior and Partner pages use `redirect("/")` for a missing session. The Partner page renders an "access required" card for a non-Partner. |
| F6 | `ensureCaregiverRole` creates profiles for any account | **Confirmed** | `authz.ts` upserts a `CaregiverProfile` for any account with no role row. It is called during the render of `caregiver/page.tsx`. Any account created through the raw `/api/auth/sign-up/email` endpoint therefore becomes a Caregiver just by opening `/caregiver`. A GET render also writes to the database. |
| F7 | Username sign-in needs `User.username`, a migration and the client plugin | **Confirmed** | `auth.ts` has only `nextCookies()`. `schema.prisma` `User` has no `username`. `auth-client.ts` has no client plugin. The installed `better-auth` ^1.7.18 ships `plugins/username` with `signInUsername` at `/sign-in/username`, a unique, lowercased `username` field, and an `isUsernameAvailable` endpoint. |
| F8 | Seniors need an email | **Confirmed** | `add-senior-form.tsx` marks email `required`. `createSeniorProfile` in both `care-links.ts` and `auth.ts` validates and uses `email`. `User.email` is `String @unique`. `lib/dashboard/caregiver.ts` shows `user.email` in the Senior list and detail. |

One observation could not be pinned to a single line of code: why a brand-new Caregiver lands on `/senior` (requirement 1.1). `registerCaregiver` creates a `CaregiverProfile`, and `resolvePostAuthPath` resolves the role from the database. The likely sources are a stale hint combined with the proxy that does not run, the sign-up session cookie set by `nextCookies()` in the server action, or the second `signIn.email` call racing the cookie write. The exploratory tests below decide which. The fix does not depend on the answer, because the destination always comes from the database after the session is established.

### Bug Condition

The bug manifests for requests where the destination, role or identifier handling is wrong. Let `actualRole` come from the database and `hintRole` from the cookie.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type
         Navigation { path, hasSession, hintRole, actualRole }
       | SignUp     { role, email, password, name }
       | SignIn     { identifier, password }
       | AddSenior  { name, password, personalNumber, email?, username? }
  OUTPUT: boolean

  MATCH input
    Navigation n:
      // 1.2, 1.3: signed-in user sees public pages
      RETURN (n.hasSession AND n.path IN ['/', '/login'])
      // 1.4: destination follows a stale or missing hint
          OR (n.hasSession AND n.hintRole != n.actualRole
              AND n.path IN ['/', '/login'])
      // 1.5: signed-in user on another role's dashboard
          OR (n.hasSession AND isDashboard(n.path)
              AND roleOfPath(n.path) != n.actualRole)
    SignUp s:
      // 1.1: lands anywhere but the dashboard of the created role,
      // and Partner cannot be created at all
      RETURN s.role IN ['caregiver', 'partner']
    SignIn i:
      // 1.6
      RETURN NOT contains(i.identifier, '@')
    AddSenior a:
      // 1.7
      RETURN a.email IS NULL AND a.username IS NOT NULL
  END MATCH
END FUNCTION
```

### Examples

- A Caregiver signs out of one account in a browser (the hint cookie stays `senior`), then signs up as a new Caregiver. The sign-up lands on `/senior`. Expected: `/caregiver`.
- A signed-in Partner opens `/`. Expected: redirect to `/partner`. Actual: the landing page renders, because the root `proxy.ts` never runs.
- A signed-in Caregiver opens `/senior`. Expected: redirect to `/caregiver`. Actual: the Senior dashboard renders, or it redirects to `/`.
- A signed-in Senior opens `/caregiver`. Expected: redirect to `/senior`. Actual: `ensureCaregiverRole` finds a Senior role and the page redirects to `/`.
- A user signs in with `margaret_h` and a password. Expected: sign-in succeeds and lands on `/senior`. Actual: the email field rejects the value.
- A Caregiver adds a Senior with username `margaret_h` and no email. Expected: the Senior and the Care_Link are created. Actual: the form requires an email.
- Edge case: a session cookie exists but the session expired in the database. Expected: no redirect loop; the user reaches `/login`.
- Edge case: sign-up with a duplicate email. Expected (unchanged): field-level "This email is already registered" and no rows written.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Unauthenticated visitors still see `/` and `/login` (3.1).
- Unauthenticated requests to `/caregiver`, `/senior`, `/partner` still redirect to `/login?from=<path>` (3.2).
- A user on their own role's dashboard still sees it (3.3).
- Email and password sign-in works as before (3.4).
- Sign-up validation order and messages (name, then email, then password, then phone) and the case-insensitive duplicate-email check are unchanged, and failures create no `User` or profile rows (3.5).
- A failed profile write still deletes the orphaned `User` and returns the generic failure message (3.6).
- Adding a Senior with an email still creates the account, `SeniorProfile`, personal number and Care_Link in one transaction, with the 50-link cap and duplicate-email check (3.7).
- `/api/*`, static assets and Next internals are untouched by the proxy, including telephony, billing and cron endpoints (3.8).
- `/caregiver` without `?senior=` shows the Senior list only (3.9).
- Server actions and data loaders keep enforcing session and role on the server (`assertCareLink`, `assertPartnerMembership`), independent of the proxy and cookie (3.10).

**Scope:**
All inputs outside `isBugCondition` are unaffected. This includes unauthenticated navigation, same-role dashboard visits, `/api/*` requests, email sign-in, and Senior creation with an email.

## Hypothesized Root Cause

1. **The proxy never runs (F1).** The root `proxy.ts` is ignored by a `src/` layout. This explains 1.2 and 1.3 and removes the only cookie-level redirect.
2. **The cookie is treated as a source of truth for destinations (F3).** The proxy sends users to `dashboardPathForRole(hint)`. The hint is never cleared on sign-out (no sign-out path exists in `src`), lives 7 days, and `dashboardPathForRole` falls back to `/caregiver` for any unknown value. A stale hint produces 1.1 and 1.4.
3. **Role checks are inconsistent and send users to the wrong place (F2, F5).** Each page has its own check and its own redirect target. None redirects to the user's own dashboard.
4. **Read-time role creation (F6).** `ensureCaregiverRole` makes a GET render grant a role. It hides missing-role bugs and lets any raw account become a Caregiver.
5. **Sign-up has one hard-wired role (F4).** `registerCaregiver` is the only registration action and the form has no role choice.
6. **Email is the only identifier (F7, F8).** Better Auth is configured without the username plugin. `User.email` is required and unique, and the Senior creation path, the form and the dashboard loaders all assume a real email.

## Correctness Properties

Property 1: Bug Condition - Navigation ends on the actual role's dashboard

_For any_ navigation where the bug condition holds (a signed-in user requests `/`, `/login`, or a dashboard that belongs to a different role, with any `hintRole` including missing, stale or forged), the fixed proxy and dashboard guard SHALL redirect, without a loop, to the dashboard of `actualRole` as resolved from the database, SHALL rewrite the hint cookie to `actualRole`, and SHALL never use `hintRole` to decide what the user may see.

**Validates: Requirements 2.2, 2.3, 2.4, 2.5**

Property 2: Bug Condition - Sign-up lands on the created role's dashboard

_For any_ valid sign-up with role `caregiver` or `partner`, the fixed sign-up flow SHALL create exactly one profile of that role, establish a session, and land on `/caregiver` or `/partner` respectively. A requested role of `senior` or any other value SHALL be rejected without writing rows.

**Validates: Requirements 2.1, 2.4**

Property 3: Bug Condition - Sign-in accepts an email or a username

_For any_ identifier and password, the fixed sign-in SHALL authenticate through the email endpoint when the identifier contains `@` and through the username endpoint otherwise, and a valid credential pair for either SHALL land on the account's role dashboard.

**Validates: Requirements 2.6**

Property 4: Bug Condition - A Senior can be created with only a username

_For any_ valid username (not taken, case-insensitively) and password, the fixed Senior creation SHALL create the account, `SeniorProfile`, personal number and Care_Link in one transaction with no user-visible email, and SHALL reject a taken or malformed username with a field-level error and no rows written.

**Validates: Requirements 2.7**

Property 5: Preservation - Non-buggy inputs behave as before

_For any_ input where the bug condition does NOT hold (unauthenticated navigation to public or protected paths, same-role dashboard visits, `/api/*` and asset paths, email sign-in, sign-up validation failures, rollback on profile-write failure, Senior creation with an email), the fixed code SHALL produce the same result as the original code, preserving redirects with `?from=`, field-level errors, rollback, the 50-link cap and server-side authorization.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10**

## Fix Implementation

### Changes Required

Assuming the root causes above are correct.

**1. Make the proxy run and give it cross-role protection**

**File**: `proxy.ts` moves to `src/proxy.ts` (`git mv`; keep the named `proxy` export and `config.matcher`).

Extract the decision into a pure function so it can be tested without Next:

```
FUNCTION decideProxyRoute(pathname, hasSession, hintRole, searchParams)
  IF isProtectedPath(pathname) AND NOT hasSession
    RETURN redirect('/login?from=' + pathname)                 // 3.2, unchanged
  IF hasSession AND pathname IN ['/', '/login']
     AND searchParams.session != 'expired'
    RETURN redirect(hintRole ? dashboardOf(hintRole) : '/post-auth')   // 2.2, 2.3
  IF hasSession AND isProtectedPath(pathname)
     AND hintRole AND roleOfPath(pathname) != hintRole
    RETURN redirect('/post-auth')                              // 2.5
  RETURN next()
END FUNCTION
```

Notes:
- `hintRole` is parsed with a new `roleFromHint(value): Role | null` that returns `null` for anything that is not a key of `ROLES`. The proxy no longer uses the `/caregiver` fallback.
- A cross-role mismatch sends the user to `/post-auth`, not straight to the hint's dashboard. A stale hint on a request that was actually correct (hint `caregiver`, real Senior opening `/senior`) is then corrected by the database instead of being bounced to the wrong place.
- `/post-auth` is excluded from redirects (it is not protected, not `/` and not `/login`), so it cannot loop.
- `session=expired` on `/login` suppresses the signed-in redirect. This breaks the loop where the session cookie exists but the session row does not.
- The proxy keeps the matcher that skips `/api`, `_next/*` and files with extensions (3.8).

**2. One server-side source of the actual role**

**File**: `src/lib/session-role.ts` (new, server only).

```
getActualRole(): Promise<
  | { status: 'signed_out' }
  | { status: 'no_role', userId }
  | { status: 'ok', userId, role }>
```

It calls `auth.api.getSession({ headers })` and then `resolveRole(userId)`. It never reads the hint. It also exports `writeRoleHint(cookieStore, role)` and `clearRoleHint(cookieStore)`, using the existing cookie attributes (`path=/`, `sameSite=lax`, `secure` in production, 7 days).

**File**: `src/lib/role-routing.ts`. Add `roleFromHint` and `roleOfPath`. Keep `dashboardPathForRole` for a valid role. Remove the silent `/caregiver` fallback from callers that handle unknown values.

**3. Resolver route**

**File**: `src/app/post-auth/route.ts` (new `GET`).

```
state = getActualRole()
signed_out -> clear hint; delete session cookie; redirect '/login?session=expired'
no_role    -> clear hint; auth.api.signOut(headers); redirect '/login?error=no_role'
ok         -> write hint(role); redirect dashboardPathForRole(role)
```

Route handlers can set cookies, which server components cannot, so this is where the hint is repaired. Its redirects target a dashboard whose guard will pass, so there is no loop.

**4. Dashboard guard**

**File**: `src/lib/require-role.ts` (new): `requireRole(required: Role)`.

- `signed_out`: `redirect('/login?session=expired')`.
- `no_role` or `role != required`: `redirect('/post-auth')`.
- Otherwise returns `{ userId, role }`.

Replace the checks in `caregiver/page.tsx`, `senior/page.tsx` and `partner/page.tsx`. The Partner page's "access required" card for non-Partners goes away, because the guard redirects first. `loadPartnerDashboard` and the other loaders keep their own server-side checks (3.10).

**5. Remove read-time role creation**

**File**: `src/lib/authz.ts`. Delete `ensureCaregiverRole`, and remove its call from `caregiver/page.tsx`. Existing role-less accounts are preserved by a one-time SQL backfill in the migration (see item 8) instead of by a write during a page render. `authz.backfill.test.ts` is replaced by a test that a role-less account is routed to sign-in and gets no profile.

Role-less accounts created later through the raw Better Auth endpoint become inert: they sign in, are signed out by `/post-auth`, and see `?error=no_role`. Disabling the raw endpoint is a separate hardening step and is listed under open questions.

**6. Sign-up with a role**

**File**: `src/app/actions/auth.ts`.

- Add `registerAccount(input: { role: 'caregiver' | 'partner', name, email, password, contactNumber? })`. The role is validated with `z.enum(['caregiver', 'partner'])` on the server, so `senior` and unknown values fail with `field: 'role'` before any write.
- The existing `validateInput`, duplicate-email check, `createAccount` and orphan-rollback logic are shared and unchanged. For `caregiver` the profile write is the current nested create with the primary contact number. For `partner` it is `prisma.partnerProfile.create({ data: { userId } })`. The Partner `BillingAccount` is not created here; it is created by the existing billing flow (confirm in tasks).
- `registerCaregiver` stays as a thin wrapper that calls `registerAccount` with `role: 'caregiver'`, so existing tests and callers keep working.
- `resolvePostAuthPath` becomes a thin wrapper over `getActualRole` and `writeRoleHint`. For `signed_out` and `no_role` it returns `/login` instead of `/caregiver`.
- Add `signOutAction()`: calls `auth.api.signOut`, then `clearRoleHint`. Wire it to the sign-out control (none was found by search in `src`; if one does not exist the dashboards need a sign-out control, which is a small addition in the same change).

**File**: `src/app/login/page.tsx`. In sign-up mode add a two-option role control (Caregiver, Partner). The phone number field shows only for Caregiver. The page calls `registerAccount`, then `signIn.email`, then navigates to `resolvePostAuthPath()`.

**7. Username sign-in**

**File**: `src/lib/auth.ts`. Add the plugin before `nextCookies()` (which must stay last):

```
username({
  minUsernameLength: 3,
  maxUsernameLength: 30,
  displayUsername: false,
  usernameValidator: (v) => /^[a-z0-9_.]+$/.test(v),
})
```

The plugin normalizes to lowercase and enforces uniqueness. The validator excludes `@`, so a username can never equal an email, which keeps the identifier rule unambiguous. `displayUsername: false` avoids a second column.

**File**: `src/lib/auth-client.ts`. Add `usernameClient()` to `plugins` and export `signIn` (already exported; it then has `signIn.username`).

**File**: `src/lib/sign-in-identifier.ts` (new): `classifyIdentifier(value): { kind: 'email' | 'username', value }`. It trims, and returns `email` when the value contains `@`. The login form uses a single "Email or username" field and calls `signIn.email` or `signIn.username` from the classification.

**File**: `prisma/schema.prisma`. Add `username String? @unique` to `User`.

**File**: `prisma/migrations/20261112000000_username_and_legacy_roles/migration.sql` (hand-written to match the existing migrations):

```
ALTER TABLE "user" ADD COLUMN "username" TEXT;
CREATE UNIQUE INDEX "user_username_key" ON "user"("username");
INSERT INTO "caregiver_profile" ("id", "userId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, u."id", NOW(), NOW() FROM "user" u
WHERE NOT EXISTS (SELECT 1 FROM "caregiver_profile" c WHERE c."userId" = u."id")
  AND NOT EXISTS (SELECT 1 FROM "senior_profile" s WHERE s."userId" = u."id")
  AND NOT EXISTS (SELECT 1 FROM "partner_profile" p WHERE p."userId" = u."id");
```

The insert keeps every existing role-less account working exactly as the old backfill did (3.4). Run `npm run db:generate` and `npm run db:migrate`, then restart `npm run dev`; the cached Prisma client keeps the old schema until a restart.

**8. Seniors without an email**

**Decision: placeholder email, not a nullable `User.email`.**

| Option | Result |
|---|---|
| Nullable `User.email` | Better Auth's core `user` schema declares `email` as required and unique, and its sign-up, sign-in and session code assume a string. Making it nullable means patching the adapter and schema contract, breaks the type of `session.user.email`, and breaks every upgrade. Rejected. |
| Placeholder email `<username>@senior.mabel.invalid` | Requires no change to Better Auth. The `.invalid` TLD is reserved and cannot receive mail. Uniqueness follows from username uniqueness, and a real email can never collide with it. The cost is that the placeholder must never be displayed or used for mail. Chosen. |

Details:
- `src/lib/placeholder-email.ts` (new): `placeholderEmailFor(username)`, `isPlaceholderEmail(email)`. Public sign-up and the Caregiver's Senior form reject a typed address whose domain is `senior.mabel.invalid`, so the placeholder namespace cannot be claimed by hand.
- `createSeniorProfile` in `src/app/actions/auth.ts` and `care-links.ts` accepts `email?` and `username?`. At least one is required. When only `username` is given the account is created with `placeholderEmailFor(username)` and the `username` field. When both are given both are stored. Username validation reuses the plugin's rule (3 to 30 chars, `[a-z0-9_.]`, lowercased). A duplicate is rejected before any write with `field: 'username'`, using a `prisma.user.findUnique({ where: { username } })` pre-check plus the plugin's own error as the backstop.
- The Care_Link transaction, 50-link cap, personal number normalization and orphan rollback are unchanged (3.7).
- `src/lib/dashboard/caregiver.ts`: the Senior `email` field becomes `contact: string`, set to the username when `isPlaceholderEmail(email)` and to the email otherwise. The Caregiver dashboard components that render it are updated to match.
- `add-senior-form.tsx`: email becomes optional, a username field is added, and a note says one of the two is required.

### Redirect loop review

| Start | Hop | End |
|---|---|---|
| Signed in, `/login`, no hint | `/post-auth` | role dashboard (guard passes) |
| Signed in as Senior, hint `caregiver`, `/senior` | proxy sends to `/post-auth` | `/senior`, hint rewritten to `senior` |
| Signed in as Caregiver, `/senior`, hint missing | passes the proxy, `requireRole` | `/post-auth` then `/caregiver` |
| Session cookie present, session row gone, `/` | `/post-auth` | `/login?session=expired` (proxy does not redirect) |
| Role-less account signs in | `/post-auth` | signed out, `/login?error=no_role` |

## Testing Strategy

### Validation Approach

First surface counterexamples on the unfixed code, then verify the fix and preservation. The repository uses Vitest and fast-check; follow the existing `*.test.ts` and `*.property.test.ts` conventions. Run `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`. Do not run `next build` while `npm run dev` is running.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples before the fix, and decide which sign-up hypothesis in the Overview is true.

**Test Plan**: Test the pure proxy decision function and the dashboard guards with a mocked session and role. Run them on the unfixed code.

**Test Cases**:
1. **Proxy location**: Assert that a proxy file exists at `src/proxy.ts` (will fail on unfixed code).
2. **Signed-in `/` and `/login`**: Signed-in request with hint `partner` and with no hint must redirect to the right dashboard (the proxy does not run in the app today; the decision function with no hint returns `/caregiver`, which fails for a Senior).
3. **Cross-role**: Caregiver requesting `/senior`, and Senior requesting `/caregiver`, must redirect to their own dashboard, not render and not go to `/` (will fail on unfixed code).
4. **Stale hint**: Hint `senior`, actual role `caregiver`, request `/login` must end at `/caregiver` (will fail on unfixed code).
5. **Role-less account**: Opening `/caregiver` must not create a `CaregiverProfile` (will fail on unfixed code).
6. **Username sign-in**: `classifyIdentifier('margaret_h')` and a sign-in with a username succeed (will fail on unfixed code).
7. **Username-only Senior**: `createSeniorProfile` without email succeeds (will fail on unfixed code).
8. **Sign-up landing**: With a stale `senior` hint and a fresh Caregiver sign-up, the returned path is `/caregiver`. (May pass on unfixed code; if it does, the sign-up symptom came from the proxy or cookie handling and the fix still covers it.)

**Expected Counterexamples**:
- Signed-in users reach `/` and `/login`; cross-role dashboards render; the fallback sends non-Caregivers to `/caregiver`.
- Possible causes: proxy not loaded, hint trusted as a destination, per-page checks that redirect to `/`.

### Fix Checking

**Goal**: For all inputs where the bug condition holds, the fixed code produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := fixed(input)
  ASSERT expectedBehavior(result)
END FOR
```

### Preservation Checking

**Goal**: For all inputs where the bug condition does NOT hold, the fixed code matches the original.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT original(input) = fixed(input)
END FOR
```

**Testing Approach**: Property-based testing, because the proxy decision and the validators have large input spaces (paths, hint values, identifiers).

**Test Plan**: Capture current behavior of the existing `auth.test.ts`, `auth.property.test.ts`, `care-links.test.ts` and `authz.property.test.ts` first, and keep them passing.

**Test Cases**:
1. **Unauthenticated redirects**: For all protected paths without a session, redirect to `/login?from=<path>`; for `/` and `/login`, pass through.
2. **Own-role dashboard**: For each role and its own path, with any hint, the guard returns without redirect.
3. **API and assets**: For any path matched by the exclusion pattern, the proxy is not invoked.
4. **Sign-up validation**: The existing field-order and message properties still hold; no rows on failure; orphan rollback still removes the `User`.
5. **Senior with email**: Creation, cap of 50, duplicate-email rejection unchanged.

### Unit Tests

- `decideProxyRoute` for each row of the redirect table, including `?session=expired`.
- `roleFromHint` rejects unknown, empty and forged values; `roleOfPath` covers sub-paths such as `/caregiver/anything`.
- `requireRole` for signed out, no role, wrong role and right role.
- `/post-auth` for the three states, checking redirect target and cookie set or cleared.
- `classifyIdentifier` for email, username, whitespace and mixed case.
- Username validation: length bounds, allowed characters, `@` rejected, case-insensitive duplicate.
- `placeholderEmailFor` and `isPlaceholderEmail`; typed placeholder-domain addresses rejected at sign-up and in the Senior form.
- `registerAccount` rejects `senior` and unknown roles before any write; creates a Partner profile for `partner`.

### Property-Based Tests

- For any path, session flag, hint (valid, invalid or missing) and actual role, the combined proxy plus guard terminates at `dashboardOf(actualRole)` within a bounded number of hops, never at a different role's dashboard (Property 1).
- For any identifier string, classification is `email` iff it contains `@`, and no valid username contains `@` (Property 3).
- For any valid username, the placeholder email is unique per username and never collides with a valid public sign-up email (Property 4).
- For any non-bug input, the fixed proxy decision equals the original decision (Property 5).

### Integration Tests

- Sign up as Caregiver and as Partner from `/login?mode=signup`, ending on `/caregiver` and `/partner`, and confirming that a leftover `senior` hint is overwritten.
- Caregiver adds a username-only Senior; sign out; sign in as that Senior with the username; land on `/senior`; the Senior opens `/caregiver` and is redirected to `/senior`.
- Sign out clears the hint; signing in as a different role ends on that role's dashboard.
- Run after the migration and a dev server restart. Verify that a seeded role-less account still reaches `/caregiver` (via the migration backfill).
- Verify a forged `scs_role` cookie cannot expose another role's data: the dashboards and loaders still deny access server-side (3.10).

## Open Questions

- Should the raw `/api/auth/sign-up/email` endpoint be disabled for HTTP callers? It would stop creation of role-less accounts. It is outside the stated requirements and is left out unless you want it.
- Should Partner sign-up collect extra details (organization name)? The `PartnerProfile` model has no such field, so this design stores none.
