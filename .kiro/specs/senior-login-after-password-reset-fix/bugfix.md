# Bugfix Requirements Document

## Introduction

A Senior never receives a password from their Caregiver. When a Caregiver adds a Senior, the Senior is emailed a link to `/reset-password?token=...`, where they choose their own password. A Senior who forgot their password uses the same page through "Forgot your password, or never chose one?" on `/login`.

After the Senior saves a new password on that page and signs in on `/login` with their email and that password, the sign-in call succeeds (the "Signed in" toast appears), but the Senior is sent back to `/login` instead of reaching the Senior dashboard at `/senior`. The Senior cannot use Mabel after choosing a password, and there is no other way for a Senior to get in.

Investigation so far:

- Better Auth's own reset and sign-in steps work. A Senior account created the way `createSeniorProfile` creates it (random placeholder hash, credential account with `accountId` equal to the user id) can be reset with the emailed token, then signed in with the new password, and `getSession` returns that Senior's session. This was checked against a real Better Auth 1.7 instance on the in-memory adapter.
- The visible bounce to `/login` comes from the app's post-sign-in routing. The places that send a just-signed-in user to `/login` are `resolvePostAuthPath` (returns `/login` when the session or role cannot be resolved), `requireRole` (`/login?session=expired` when signed out), and `/post-auth` (`/login?session=expired` or, after signing out, `/login?error=no_role`).
- The exact root cause (session not visible to the server, role not resolved, or a stale cookie or role hint left from the reset flow) is not yet confirmed and is to be pinned down in the design phase with a reproduction against the Prisma adapter.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a Senior has set a new password through the `/reset-password` link (first-time setup from the Caregiver's invite) AND signs in on `/login` with their email and that new password THEN the system reports the sign-in as successful but sends the Senior back to `/login` instead of `/senior`

1.2 WHEN a Senior has set a new password through the `/reset-password` link requested from "Forgot your password, or never chose one?" AND signs in on `/login` with their email and that new password THEN the system reports the sign-in as successful but sends the Senior back to `/login` instead of `/senior`

1.3 WHEN a Senior is bounced back to `/login` after such a sign-in THEN the system leaves the Senior with no way to reach the Senior dashboard, because every retry repeats the same bounce

### Expected Behavior (Correct)

2.1 WHEN a Senior has set a new password through the `/reset-password` link (first-time setup from the Caregiver's invite) AND signs in on `/login` with their email and that new password THEN the system SHALL establish a session the server recognizes as that Senior and SHALL land the Senior on `/senior`

2.2 WHEN a Senior has set a new password through the `/reset-password` link requested from "Forgot your password, or never chose one?" AND signs in on `/login` with their email and that new password THEN the system SHALL establish a session the server recognizes as that Senior and SHALL land the Senior on `/senior`

2.3 WHEN a Senior reaches `/senior` after such a sign-in THEN the system SHALL keep the Senior signed in on later requests to `/senior` until they sign out or the session expires, without redirecting to `/login`

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a Senior signs in on `/login` with the wrong password, or with the old placeholder password after a reset THEN the system SHALL CONTINUE TO reject the sign-in and keep the Senior on `/login` with an error message

3.2 WHEN the `/reset-password` token is missing, already used, or expired THEN the system SHALL CONTINUE TO refuse to change the password and offer to email a new link, without saying whether the email has an account

3.3 WHEN a Senior saves a new password through a valid `/reset-password` link THEN the system SHALL CONTINUE TO mark the Senior's email as verified, spend the token so it cannot be used again, and never show or log the token or the full link

3.4 WHEN a Caregiver or Partner signs in on `/login` THEN the system SHALL CONTINUE TO land them on their own dashboard, or on `/verify` when their email or phone is not yet verified

3.5 WHEN a Caregiver adds a Senior THEN the system SHALL CONTINUE TO create the Senior without a session, keep the Caregiver's own session, and email the Senior a link to choose their password

3.6 WHEN a signed-in Senior changes their password from the "My account" card on `/senior` THEN the system SHALL CONTINUE TO require the current password, sign out their other sessions, and keep the current session signed in

3.7 WHEN a signed-out visitor requests `/senior`, `/caregiver` or `/partner` THEN the system SHALL CONTINUE TO send them to `/login`

3.8 WHEN a signed-in account has no role profile THEN the system SHALL CONTINUE TO sign it out at `/post-auth` and send it to `/login?error=no_role`

3.9 WHEN a signed-in user's role does not match the dashboard they request THEN the system SHALL CONTINUE TO send them through `/post-auth` to their own dashboard, with the role read from the database and never from the `scs_role` hint cookie
