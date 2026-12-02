# Bugfix Requirements Document

## Introduction

Role-based routing after authentication is broken, and sign-in only supports email. Three symptoms are reported:

1. After creating an account, the user lands on the senior dashboard/profile instead of the dashboard for the role they signed up as.
2. A signed-in user can still open the marketing landing page (and the login page). The proxy (`proxy.ts`) is meant to redirect them to their role's dashboard and does not do so reliably.
3. Sign-in accepts only an email address. A Caregiver who adds a Senior must supply an email for that Senior, and the Senior cannot sign in with just a username.

The three roles are Caregiver (`/caregiver`), Senior (`/senior`) and Partner (`/partner`). Each must reach only its own dashboard, and each must be able to sign in with either an email or a username.

Assumptions to confirm in review:
- Public sign-up creates Caregiver or Partner accounts. Senior accounts are created by a Caregiver from the dashboard, as they are today.
- A username is unique and case-insensitive, and is distinct from every email address.
- Existing accounts that have an email keep working unchanged.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a user completes sign-up THEN the system sends them to the senior dashboard/profile (or to a dashboard that does not match the role of the account just created) instead of the dashboard for that account's role.

1.2 WHEN an authenticated user requests the landing page (`/`) THEN the system renders the landing page instead of redirecting to the user's role dashboard.

1.3 WHEN an authenticated user requests `/login` (including `/login?mode=signup`) THEN the system can render the sign-in form instead of redirecting to the user's role dashboard.

1.4 WHEN the role hint cookie (`scs_role`) is missing, stale, or left over from a previous account (for example after signing out and signing in as a different role) THEN the system redirects the user to the wrong dashboard.

1.5 WHEN an authenticated user opens a dashboard that belongs to a different role (for example a Caregiver requests `/senior`) THEN the proxy lets the request through and the role mismatch is only handled later in the page, with a redirect to `/` rather than to the user's own dashboard.

1.6 WHEN a user signs in with a username in the sign-in form THEN the system rejects it, because the field accepts only an email address.

1.7 WHEN a Caregiver adds a Senior THEN the system requires an email address for the Senior and offers no way to create the Senior with only a username.

### Expected Behavior (Correct)

2.1 WHEN a user completes sign-up THEN the system SHALL send them to the dashboard for the role of the account just created (`/caregiver` for a Caregiver, `/partner` for a Partner), and SHALL NOT send them to `/senior` unless the account is a Senior.

2.2 WHEN an authenticated user requests the landing page (`/`) THEN the system SHALL redirect them to their role dashboard before the landing page is rendered.

2.3 WHEN an authenticated user requests `/login` (with or without `?mode=signup`) THEN the system SHALL redirect them to their role dashboard.

2.4 WHEN the role hint cookie is missing, stale, or does not match the signed-in account THEN the system SHALL still route the user to the dashboard for their actual role, SHALL rewrite the hint on sign-in and sign-up, and SHALL clear the hint on sign-out.

2.5 WHEN an authenticated user requests a dashboard that belongs to a different role THEN the system SHALL redirect them to their own role dashboard instead of showing the other role's area or a redirect to `/`.

2.6 WHEN a user submits either an email address or a username together with a password in the sign-in form THEN the system SHALL authenticate them with that identifier and land them on their role dashboard.

2.7 WHEN a Caregiver adds a Senior THEN the system SHALL allow the Senior to be created with a username and password and no email address, SHALL reject a username that is already taken (case-insensitive) or that is not a valid username, and SHALL create the Care_Link to that Caregiver as it does today.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN an unauthenticated visitor requests the landing page (`/`) or `/login` THEN the system SHALL CONTINUE TO render those pages.

3.2 WHEN an unauthenticated visitor requests `/caregiver`, `/senior` or `/partner` THEN the system SHALL CONTINUE TO redirect them to `/login` with the original path in `?from=`.

3.3 WHEN an authenticated user requests the dashboard for their own role THEN the system SHALL CONTINUE TO render it.

3.4 WHEN a user signs in with an existing email address and password THEN the system SHALL CONTINUE TO authenticate them and land them on their role dashboard.

3.5 WHEN sign-up input fails validation (empty name, malformed email, password outside 8-128 characters, duplicate email, invalid phone number) THEN the system SHALL CONTINUE TO return the same field-level error and create no account or profile.

3.6 WHEN a profile write fails after the account is created THEN the system SHALL CONTINUE TO remove the orphaned account and report a generic failure.

3.7 WHEN a Caregiver adds a Senior with an email address THEN the system SHALL CONTINUE TO create the account, the Senior profile, the personal number and the Care_Link in one step, and SHALL CONTINUE TO enforce the 50-link cap and the duplicate-email check.

3.8 WHEN requests go to `/api/*` routes, static assets or Next internals THEN the proxy SHALL CONTINUE TO leave them untouched, including telephony webhooks, billing webhooks and cron endpoints.

3.9 WHEN a Caregiver views the caregiver dashboard without a `?senior=` parameter THEN the system SHALL CONTINUE TO show the senior list without opening any Senior's detail view.

3.10 WHEN dashboards and server actions check the session and role THEN the system SHALL CONTINUE TO enforce authorization server-side, independent of any proxy or cookie hint.
