# Bugfix Requirements Document

## Introduction

When a caregiver submits the Add senior form on `/caregiver`, the browser ends up on `http://0.0.0.0:3000/senior` instead of staying on the caregiver dashboard with the new senior listed.

Investigation found two linked causes:

1. **Session hijack (root cause).** `addSenior` calls `createSeniorProfile`, which calls Better Auth `auth.api.signUpEmail` (`src/app/actions/auth.ts`, `createAccount`). Better Auth signs in the newly created user by default, and the `nextCookies()` plugin in `src/lib/auth.ts` writes that session cookie onto the Server Action response. The caregiver's browser session is therefore replaced by the new senior's session. The follow-up `router.push("/caregiver?senior=<id>")` then reaches the proxy (`src/proxy.ts`) or the dashboard guard as a senior, and the user is sent to `/senior`. The caregiver is silently signed out and signed in as the senior.
2. **Redirect host (secondary).** `src/proxy.ts` builds the redirect with `new URL(decision.path, request.url)`. When the dev server is bound to `0.0.0.0`, `request.url` carries that host, so the redirect points at `0.0.0.0:3000`. This is why the wrong host shows up. It does not cause the redirect itself.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a caregiver successfully adds a senior THEN the system replaces the caregiver's session cookie with a session for the newly created senior account.

1.2 WHEN the caregiver's session has been replaced by the senior's session and the browser navigates to `/caregiver?senior=<id>` THEN the system redirects the user to `/senior` rather than showing the caregiver dashboard.

1.3 WHEN the system issues a redirect from `src/proxy.ts` while the server is reached through a `0.0.0.0` bind address THEN the system builds the redirect URL from `request.url` and sends the browser to `0.0.0.0:3000` instead of the host the user used.

1.4 WHEN a caregiver adds a senior THEN the system leaves the caregiver unable to see the new senior in the dashboard list, because the caregiver is no longer signed in as themselves.

### Expected Behavior (Correct)

2.1 WHEN a caregiver successfully adds a senior THEN the system SHALL keep the caregiver's existing session cookie and SHALL NOT create or set a session for the new senior account.

2.2 WHEN a caregiver successfully adds a senior THEN the system SHALL leave the caregiver on `/caregiver` (with the new senior selected) and SHALL NOT redirect to `/senior`.

2.3 WHEN the system issues a redirect from `src/proxy.ts` THEN the system SHALL build the target URL from the host the client used (for example the `Host` / `X-Forwarded-Host` header or the configured public base URL), and SHALL NOT expose `0.0.0.0` as the redirect host.

2.4 WHEN a caregiver adds a senior THEN the system SHALL show the newly added senior in the caregiver dashboard senior list after the action completes.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a new caregiver or partner registers through the public registration flow THEN the system SHALL CONTINUE TO create the account and sign the new user in as it does today.

3.2 WHEN a caregiver adds a senior with a valid name, password, personal number and an email or username THEN the system SHALL CONTINUE TO create exactly one senior account, one `SeniorProfile`, and an active care link to that caregiver, and assign an available paid seat.

3.3 WHEN adding a senior fails validation (duplicate email, taken username, weak password, no available seat, care link cap reached) THEN the system SHALL CONTINUE TO return the same typed error and create no partial records.

3.4 WHEN a senior signs in with their own credentials THEN the system SHALL CONTINUE TO create a session for them and route them to `/senior`.

3.5 WHEN a signed-out user requests a protected route, or a signed-in user requests a route for a different role THEN the system SHALL CONTINUE TO redirect to `/login` or `/post-auth` as it does today.

## Bug Condition

```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type AddSeniorRequest (caregiver session + valid senior details)
  OUTPUT: boolean

  RETURN X.session.role = "caregiver" AND addSenior(X) succeeds
END FUNCTION
```

```pascal
// Property: Fix Checking - Caregiver session survives adding a senior
FOR ALL X WHERE isBugCondition(X) DO
  result ← addSenior'(X)
  ASSERT result.ok = true
  ASSERT sessionAfter(X).userId = X.session.userId
  ASSERT sessionAfter(X).role = "caregiver"
  ASSERT result.seniorId IN dashboardSeniorList(X.session.userId)
END FOR
```

```pascal
// Property: Preservation Checking
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT F(X) = F'(X)
END FOR
```

Counterexample: a signed-in caregiver submits the Add senior form with a new username and password. The action returns `ok: true`, the session cookie now belongs to the senior, and the next navigation lands on `/senior`.
