# Implementation Plan: Registration Phone and Email Verification

## Overview

Implementation is in TypeScript, following the design. The order is: schema and config, provider clients (Resend, Surge) and email templates, rate limiting and verification actions, the verification gate, registration and UI changes, then the data wipe script. Each step is wired into the previous ones. Property tests use `fast-check` with at least 100 runs and a `// Feature: registration-phone-email-verification, Property N: ...` comment.

Safety rules for every task:

- Never open, read, or print `.env` or any `.env.*` file except `.env.example`. Use fake values in tests.
- Tests replace Resend and Surge `fetch` calls with fakes. No real email or SMS is sent.
- The Next.js version has breaking changes. Read the relevant guide in `node_modules/next/dist/docs/` before writing route handlers or server component code.
- Do not run `next build` while the dev server runs. Check work with `npx tsc --noEmit`, `npx eslint src scripts` and `npm test`.
- After the Prisma schema change, tell the user to restart `npm run dev`.

## Tasks

- [x] 1. Schema, migration, and configuration
  - [x] 1.1 Extend the Prisma schema and add a migration
    - Add `verificationPhoneNumber String?` and `phoneVerified Boolean @default(false)` to `User`, with `@@index([verificationPhoneNumber])`
    - Add `PhoneVerification` (`surgeVerificationId` unique, `status`, timestamps, cascade on user) and `VerificationSendLog` (`channel`, `sentAt`, index on `[userId, channel, sentAt]`) models and back-relations on `User`
    - Write one migration under `prisma/migrations/` that succeeds against a database that already contains rows
    - Run `prisma generate` only. Do not run `migrate` against any real database
    - _Requirements: 1.7, 3.3, 3.8, 7.2_

  - [x] 1.2 Document new variables in `.env.example`
    - Add `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `SURGE_API_KEY`, `SURGE_ACCOUNT_ID`, `SURGE_WEBHOOK_SECRET` with comments and no values
    - Do not add an SMS feature flag or a SignalWire sending number for verification
    - _Requirements: 8.1_

  - [x] 1.3 Write a unit test for `.env.example` content
    - Read only `.env.example`. Assert the five variables are present with empty values and no SMS flag exists
    - _Requirements: 8.1_

- [x] 2. Email sender and branded templates
  - [x] 2.1 Implement `src/lib/email.ts`
    - `sendEmail` reads `RESEND_API_KEY` and `RESEND_FROM_EMAIL` lazily, returns `config_missing` naming the variable without a network call, uses a 10-second `AbortSignal.timeout`, and maps errors to `send_failed`
    - Log failures through `logError` without the key, token, or response body
    - Expose an injectable fetch so tests use fakes
    - _Requirements: 2.2, 2.8, 8.2, 7.5_

  - [x] 2.2 Write property tests for the email sender
    - **Property 8: A Resend failure never changes the Account and never leaks the API key**
    - **Property 31: Missing email configuration fails closed without a network call**
    - **Validates: Requirements 2.2, 2.8, 8.2**

  - [x] 2.3 Implement the email templates
    - Create `src/lib/email-templates/layout.ts` with `escapeHtml` and `renderEmailLayout` using the design-system tokens, font stacks, lamp motif, mono eyebrow, and a pill CTA with a minimum height of 44px
    - Create `verification-email.ts` and `welcome-email.ts` as pure functions returning `{ subject, html, text }`
    - Include the 24-hour expiry, the ignore-if-not-you line, the name "Mabel", `alt` text on images, and a plain-text body with the link and expiry. Mask phone numbers to the last 4 digits
    - Use no gradients, emoji, or left-border cards. Keep the layout single-column for 375px
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 6.1, 6.2_

  - [x] 2.4 Write property tests for the templates
    - **Property 22: Email template structural and content invariants hold for all generated input**
    - **Property 23: Plain-text alternative always contains the link and expiry**
    - **Property 24: Email rendering is a pure function**
    - **Property 25: Recipient names are always HTML-escaped**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.7, 5.9, 5.10, 5.12, 5.13, 10.1, 10.2**

- [x] 3. Surge client
  - [x] 3.1 Implement `src/lib/surge.ts`
    - `createPhoneVerification` posts to `https://api.surge.app/accounts/{SURGE_ACCOUNT_ID}/verifications` with `{ phone_number }` and a Bearer key
    - `checkPhoneVerification` posts to `https://api.surge.app/verifications/{id}/checks` with `{ code }`
    - Map 429 `destination_rate_limit` (with `Retry-After`) to `rate_limited`, 422 `opted_out` to `opted_out` with Surge's message, other errors and the 10-second timeout to `send_failed`, and missing config to `config_missing` without a network call
    - Implement `verifySurgeWebhook` (HMAC-SHA256 over `id.timestamp.body`, base64-decoded secret without `whsec_`, any `v1,` entry, `timingSafeEqual`, 5-minute window)
    - Log only the verification id and result, never the code or the full phone number
    - Do not touch SignalWire code
    - _Requirements: 3.2, 3.5, 3.10, 3.11, 3.12, 3.14, 3.15, 3.16, 8.3_

  - [x] 3.2 Write property test for webhook verification
    - **Property 18: Surge webhook signatures verify correctly and reject tampering or staleness**
    - **Validates: Requirements 3.16**

  - [x] 3.3 Write property and unit tests for the Surge client
    - **Property 15: Unexpected Surge failures never throw and never change the Account**
    - **Property 16: No Surge call is made while unconfigured**
    - **Property 17: Logs and responses never contain the code or more than 4 digits of the phone number**
    - Unit tests for the exact URL, header, and body (3.2), `opted_out` passthrough (3.11), and `Retry-After` parsing
    - **Validates: Requirements 3.2, 3.11, 3.12, 3.13, 3.14, 8.3**

- [x] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Rate limiting, verification actions, and routes
  - [x] 5.1 Implement `src/lib/verification-rate-limit.ts`
    - `checkAndRecordSend(channel, key)` counts `VerificationSendLog` rows in the last 60 minutes and allows at most 3 per Account (email) or per phone number (sms)
    - Write a log row only for accepted sends, inside a short transaction
    - _Requirements: 3.8, 3.9, 7.2_

  - [x] 5.2 Write property tests for rate limiting
    - **Property 13: Resend rate limits hold per channel and per key, across any request sequence**
    - **Property 14: Surge rate-limit and opt-out responses surface the right wait window**
    - **Validates: Requirements 3.8, 3.9, 3.10, 7.2, 10.5**

  - [x] 5.3 Implement `src/app/actions/verification.ts`
    - Token helpers: 128-bit random token, SHA-256 hash stored in the existing `Verification` table, 24-hour expiry, link built from `APP_BASE_URL` only, constant-time hash comparison
    - Actions: `resendVerificationEmail`, `sendPhoneVerificationCode`, `checkPhoneVerificationCode`, `getVerificationStatus`. Each uses the caller's own session and takes no account-id parameter
    - Resend invalidates earlier unused tokens, supersedes earlier `PhoneVerification` rows, and marks `exhausted` rows so no further checks reach Surge
    - Map provider failures to the fixed messages from the requirements. When Surge is unconfigured, report a pending state and make no request
    - Mark the phone verified only for `ok` and `already_verified`. Send the welcome email exactly once when the second of the two verifications completes. Record welcome-send failures silently
    - _Requirements: 2.1, 2.3, 2.4, 2.7, 2.8, 3.1, 3.3, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 6.1, 6.2, 6.3, 7.1, 7.3, 7.4, 7.5, 7.6_

  - [x] 5.4 Write property tests for the verification actions
    - **Property 5: Verification tokens are hashed, unpredictable, and time-bounded**
    - **Property 7: Resending an email invalidates prior tokens and issues exactly one new one**
    - **Property 11: Surge check results map to verification state correctly**
    - **Property 12: An exhausted verification accepts no further checks**
    - **Property 26: The welcome email fires exactly once, only on the completing transition**
    - **Property 27: The welcome email links to the correct role dashboard**
    - **Property 28: A welcome-email send failure never un-verifies the account or surfaces an error**
    - **Property 29: Verification actions require the caller's own session**
    - **Property 30: Verification links always use the configured app origin**
    - **Property 32: The secrets redaction invariant holds across every failure path in this feature**
    - **Validates: Requirements 2.3, 2.4, 2.7, 3.5, 3.6, 3.7, 6.1, 6.2, 6.3, 7.3, 7.5, 7.6, 10.4**

  - [x] 5.5 Implement `src/app/api/verify-email/route.ts`
    - `GET` hashes the token, checks expiry, then in one transaction sets `User.emailVerified` and invalidates the token. Redirect to `/verify?email=confirmed` or `/verify?email=invalid`
    - For an already verified email, show the already-verified result and create no new token. Trigger the welcome email when this completes verification
    - _Requirements: 2.5, 2.6, 2.9, 7.1_

  - [x] 5.6 Write property tests for the verify-email route
    - **Property 6: Opening a verification link is correct for every token state**
    - **Property 9: Re-opening a link for an already-verified email issues no new token**
    - **Validates: Requirements 2.5, 2.6, 2.9**

  - [x] 5.7 Implement `src/app/api/webhooks/surge/route.ts`
    - `POST` returns 503 and records a configuration failure naming `SURGE_WEBHOOK_SECRET` when it is unset, returns 401 on a bad signature, and does not touch the database in either case
    - _Requirements: 3.16, 8.4_

- [x] 6. Verification gate
  - [x] 6.1 Implement `src/lib/verification-gate.ts` and extend `src/lib/require-role.ts`
    - `checkVerificationGate` exempts Seniors without a query, requires `emailVerified && phoneVerified` for Caregiver and Partner from the database, and returns `error` on a database failure
    - `requireRole` redirects unverified accounts to `/verify`. On `error` it denies access with "Something went wrong. Please try again."
    - _Requirements: 4.2, 4.3, 4.5, 4.6, 4.7_

  - [x] 6.2 Write property tests for the gate
    - **Property 19: The verification gate allows access only when both checks are true, and never on stale client state**
    - **Property 20: Senior accounts are always exempt**
    - **Property 21: A gate read failure always denies access**
    - **Validates: Requirements 4.2, 4.3, 4.5, 4.6, 4.7**

- [x] 7. Registration flow and UI
  - [x] 7.1 Update `registerAccount` in `src/app/actions/auth.ts`
    - Replace `contactNumber` with a required `phoneNumber` for both roles. Normalize it with `normalizeToE164`, returning "Phone number is required" or "Enter a valid phone number" on `phoneNumber`
    - Reject a number already on a verified account with "This phone number is already registered"
    - Store `verificationPhoneNumber` and `phoneVerified: false`, and for Caregivers create the primary contact number from the same value in the same atomic write, keeping the existing rollback on failure
    - After commit, send the verification email and create the Surge verification best-effort. Failures keep the account
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.8, 3.1, 3.12_

  - [x] 7.2 Write property tests for registration
    - **Property 1: Invalid phone input is rejected with no write**
    - **Property 2: Duplicate verified phone number is rejected**
    - **Property 3: Caregiver registration writes phone number atomically with a verified flag of false**
    - **Property 4: Exactly one verification email is sent on successful registration**
    - **Property 10: Exactly one Surge verification is created per registration, when configured**
    - Update existing `auth*.test.ts` files that use `contactNumber`
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 3.1, 3.3**

  - [x] 7.3 Update the sign-up form in `src/app/login/page.tsx`
    - Add a required "Phone number" input for Caregiver and Partner using the existing field components
    - Redirect to `/verify` after successful registration. Redirect unverified sign-ins to `/verify` too
    - _Requirements: 1.8, 4.1, 4.4_

  - [x] 7.4 Create `src/app/verify/page.tsx`
    - Session-gated server component showing email and phone status (masked phone), "Resend email", a 6-digit code form, and "Text me a new code", with the fixed messages from the requirements
    - Show pending state when Surge is unconfigured and the email path plus support contact on `opted_out`. Redirect to the role dashboard once both are verified. Use minimal `use client` for the forms
    - _Requirements: 2.6, 3.6, 3.7, 3.10, 3.11, 3.12, 3.13, 4.1, 4.3, 4.4_

  - [x] 7.5 Write unit tests for the form and verify page
    - Phone field renders for both roles, redirect targets, resend buttons call the right actions, and the invalid-link message offers resend
    - _Requirements: 1.8, 2.6, 4.1, 4.4_

- [x] 8. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. One-time data wipe script (write and test only)
  - Agent constraint: the script is written and tested only. The agent must never run it against the database named by `DATABASE_URL` or any real database, and must never run it without `--dry-run` against anything. Only tests with injected fakes or an isolated database may call its functions. Running it on real data is left to the user.

  - [x] 9.1 Implement `scripts/wipe-user-data.ts`
    - Structure the logic as exported functions (argument parsing, URL redaction, guard checks, wipe) with an injectable database client, plus a thin CLI entry point
    - Flags: `--confirm=<db-name>`, `--remote-target=<host>`, `--production-confirm=<phrase>`, `--dry-run`, `--include-reference-data`
    - Print host and database name without the password, and per-table row counts, before asking for confirmation. Require a typed database name
    - Refuse non-local hosts (not `localhost`, `127.0.0.1`, or the Compose database host) without the remote flag, and production without the remote flag and the second phrase. Exit non-zero before any deletion on a failed check
    - Delete all `user`-rooted tables in dependency order in one transaction. Keep `retention_config` and `processed_webhook_event` unless the include flag is set. Print per-table deleted counts and confirm `user` is empty
    - Read configuration only from `process.env`. Never open `.env` files. Do not add it to any `package.json` lifecycle script, CI, Docker, or startup code
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12_

  - [x] 9.2 Write property tests for the wipe script against a fake client
    - **Property 33: The wipe script deletes exactly the configured tables and nothing else, atomically**
    - **Property 34: The wipe script's confirmation gates hold for every invalid combination**
    - **Property 35: The wipe script's startup banner never prints the password and always prints accurate counts**
    - **Property 36: Dry-run never changes data but reports the same counts a real run would**
    - **Property 37: The completion summary matches what was actually deleted**
    - Use an in-memory fake client or an isolated database. Never read `DATABASE_URL` from `.env`. Fail the test if the target equals the real configured database
    - **Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6, 9.7, 9.9, 9.10, 9.11, 10.7**

  - [x] 9.3 Write static tests for the wipe script
    - Assert no `package.json` script, workflow, Dockerfile, or `docker-compose.yml` references `wipe-user-data`, and the script source contains no `.env` file reads
    - _Requirements: 9.8, 9.12, 10.7_

- [x] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Migrate SMS provider from Surge to Prelude
  - Tasks 1 to 10 above are completed history written against Surge and are left unchanged. This section replaces the Surge integration with the Prelude Verify v2 API as described in the updated requirements and design (Prelude facts and adaptations are in design.md).
  - Env vars become `PRELUDE_API_KEY` and `PRELUDE_WEBHOOK_SECRET` (a PEM public key, used only if the webhook route is enabled). `SURGE_ACCOUNT_ID` is dropped.
  - Do not edit the applied migration `20261113000000_phone_email_verification`. Tests use fakes for `fetch`. Never read `.env` files other than `.env.example`.

  - [x] 11.1 Rename the Prisma field and add a column-rename migration
    - In `prisma/schema.prisma`, rename `PhoneVerification.surgeVerificationId` to `preludeVerificationId`, keeping `@unique`
    - Add one new migration under `prisma/migrations/` that runs `ALTER TABLE "phone_verification" RENAME COLUMN "surgeVerificationId" TO "preludeVerificationId"` and renames the index `phone_verification_surgeVerificationId_key` to `phone_verification_preludeVerificationId_key`, preserving existing rows
    - Run `prisma generate` only. Do not run `migrate` against any real database. Tell the user to restart `npm run dev` afterwards
    - _Requirements: 3.3, 3.8_

  - [x] 11.2 Update `.env.example` and its test
    - Replace `SURGE_API_KEY`, `SURGE_ACCOUNT_ID`, and `SURGE_WEBHOOK_SECRET` with `PRELUDE_API_KEY` and `PRELUDE_WEBHOOK_SECRET`, with comments and no values. Comment that `PRELUDE_WEBHOOK_SECRET` holds the PEM public key and is only needed if the webhook route is enabled
    - Update `scripts/env-example.test.ts` to assert the new variables are present with empty values and that no `SURGE_*` variable and no SMS flag remain. Read only `.env.example`
    - _Requirements: 8.1_

  - [x] 11.3 Implement `src/lib/prelude.ts` and remove `src/lib/surge.ts`
    - `createPhoneVerification(e164)` posts to `https://api.prelude.dev/v2/verification` with `{ target: { type: "phone_number", value }, options: { code_size: 6 } }` and a Bearer `PRELUDE_API_KEY`, with a 10-second `AbortSignal.timeout` and an injectable fetch. Include `options.callback_url` only when `PRELUDE_WEBHOOK_SECRET` is set
    - Map create statuses: `success` and `retry` to ok with the `vrf_` id, `shadow_blocked` to ok, `blocked` and `challenged` to a `blocked` failure carrying only `reason`. Map 429 `rate_limited`, `premature_retry`, `too_many_attempts`, and `too_many_checks` to `rate_limited` with `Retry-After` seconds. Map other errors, malformed bodies, and timeouts to `send_failed`, and a missing key to `config_missing` without a network call
    - `checkPhoneVerification(e164, code)` posts to `https://api.prelude.dev/v2/verification/check` with `{ target, code }`. Map `success`, `failure`, and `expired_or_not_found`, treat any other status as `failure`, and map 429 `too_many_checks` to a `too_many_checks` result with `Retry-After`
    - Implement `verifyPreludeWebhook` (strip `rsassa-pss-sha256=`, Base64URL decode, `crypto.verify` with RSASSA-PSS, SHA-256, `RSA_PSS_SALTLEN_AUTO`, over the raw body bytes; return false on a missing or malformed header)
    - Log only the verification id and check status. Delete `src/lib/surge.ts`. Do not touch SignalWire code
    - _Requirements: 3.2, 3.4, 3.5, 3.6, 3.7, 3.10, 3.11, 3.12, 3.14, 3.15, 3.16, 8.3_

  - [x] 11.4 Update the verification service, actions, rate limiting, and verify page for check-by-target
    - In `src/app/actions/verification.ts`, `src/lib/verification-service.ts`, and any other importer of `src/lib/surge.ts`, switch to `src/lib/prelude.ts`. Send the check with the session user's `verificationPhoneNumber` instead of a stored verification id
    - Mark the phone verified only for check status `success`. Answer an already-verified Account as success with no Prelude request. Map `failure`, `expired_or_not_found`, and other statuses to "That code is incorrect or has expired"
    - On `too_many_checks`, mark the local `PhoneVerification` row `exhausted`, reject later checks locally, and surface the `Retry-After` wait. On resend, reuse the local row when Prelude returns the same verification id (upsert on `preludeVerificationId`), and supersede the earlier row when the id differs
    - Map create `rate_limited` to "Please wait a moment before requesting another code." with the `Retry-After` wait, and `blocked` to "We can't text this number. Verify with email or contact support." with the email path and support contact. Keep the 3-sends-per-60-minutes limit in `src/lib/verification-rate-limit.ts`, with no other behavior change
    - Update `src/app/verify/page.tsx` and `src/app/verify/verify-forms.tsx` for the new messages and the `blocked` state. Update the pending state to key off `PRELUDE_API_KEY` only. Update `src/app/actions/auth.ts` if it references the Surge client
    - _Requirements: 3.1, 3.3, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 8.3_

  - [x] 11.5 Change the webhook route from Surge to Prelude
    - Move `src/app/api/webhooks/surge/route.ts` to `src/app/api/webhooks/prelude/route.ts`. Return 503 and record a configuration failure naming `PRELUDE_WEBHOOK_SECRET` when it is unset, 401 for a missing, malformed, or non-verifying `X-Webhook-Signature` (using the raw body bytes), and 200 otherwise. Make no database writes. Expand `\n` escapes in the PEM value
    - Delete the Surge route. If the owner decides to drop webhooks instead, remove the route, the variable, and `options.callback_url` in 11.3 and record that decision in design.md
    - _Requirements: 3.16, 8.4_

  - [x] 11.6 Update the Prelude client tests
    - Rename `src/lib/surge.test.ts` to `src/lib/prelude.test.ts` and rewrite it for the exact create and check URL, header, and body (3.2, 3.5), create status mapping, 429 code and `Retry-After` parsing, `too_many_checks` on check, and typed `send_failed` on other errors and timeouts
    - Keep the property tests for unexpected failures, unconfigured calls, and log redaction, renamed for Prelude
    - **Property 15: Unexpected Prelude failures never throw and never change the Account**
    - **Property 16: No Prelude call is made while unconfigured**
    - **Property 17: Logs and responses never contain the code or more than 4 digits of the phone number**
    - **Validates: Requirements 3.2, 3.5, 3.10, 3.11, 3.12, 3.13, 3.14, 8.3**

  - [x] 11.7 Update the webhook tests
    - Rename `src/lib/surge-webhook.property.test.ts` to `src/lib/prelude-webhook.property.test.ts`. Generate RSA key pairs with Node `crypto`, sign random bodies with RSASSA-PSS (SHA-256, maximum salt length), and cover tampering, wrong key, and missing or unprefixed header. Remove the timestamp and `whsec_` cases
    - **Property 18: Prelude webhook signatures verify correctly and reject tampering**
    - Rename and update `src/app/api/webhooks/surge/route.test.ts` for the new path, the 503, 401, and 200 outcomes, and no database access
    - **Validates: Requirements 3.16, 8.4**

  - [x] 11.8 Update the rate limit tests
    - Rename `src/lib/surge-rate-limit.property.test.ts` to `src/lib/prelude-rate-limit.property.test.ts`. Cover the 3-sends-per-60-minutes limit and the surfaced `Retry-After` wait for `rate_limited`, `premature_retry`, `too_many_attempts`, and `too_many_checks`
    - **Property 13: Resend rate limits hold per channel and per key, across any request sequence**
    - **Property 14: Prelude rate-limit responses surface the right wait window**
    - **Validates: Requirements 3.8, 3.9, 3.10, 7.2, 10.5**

  - [x] 11.9 Update the verification and registration property tests
    - In `src/app/actions/verification.property.test.ts`, update fakes and assertions: only `success` marks the phone verified, an already-verified Account makes no Prelude request, `too_many_checks` exhausts the row and blocks further checks, and a same-id resend reuses the row
    - **Property 11: Prelude check statuses map to verification state correctly**
    - **Property 12: An exhausted verification accepts no further checks**
    - In `src/app/actions/auth.registration.property.test.ts`, update the fake client and env handling to `PRELUDE_API_KEY`
    - **Property 10: Exactly one Prelude verification is created per registration, when configured**
    - **Validates: Requirements 3.1, 3.3, 3.5, 3.6, 3.7, 3.8, 10.4**

  - [x] 11.10 Update the verify page tests
    - Update `src/app/verify/page.test.tsx` for the new messages, the `blocked` state with the email and support options, the `too_many_checks` wait message, and the pending state when `PRELUDE_API_KEY` is unset
    - _Requirements: 3.6, 3.7, 3.10, 3.11, 3.12, 3.13_

  - [x] 11.11 Checkpoint - tsc, eslint, and the full test suite
    - Run `npx tsc --noEmit`, `npx eslint src scripts`, and `npm test`. Confirm no `surge` references remain in `src` or `scripts` outside generated Prisma output and comments about the migration history. Do not run `next build` while the dev server runs
    - Ensure all tests pass, ask the user if questions arise.
## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The wipe script tests in task 9 are required by the user and are not optional.
- Each task references specific requirements for traceability.
- Property tests validate universal correctness properties. Unit tests validate specific examples and edge cases.
- Tasks 1 to 10 are completed history written against Surge. Task 11 replaces Surge with Prelude. The Prelude request shapes in design.md come from the Prelude API reference and should be confirmed against a live call with a Prelude test number by the user.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3", "2.1", "2.3", "3.1", "9.1"] },
    { "id": 2, "tasks": ["2.2", "2.4", "3.2", "3.3", "5.1", "9.2", "9.3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5.2", "5.3", "6.1"] },
    { "id": 5, "tasks": ["5.4", "5.5", "5.7", "6.2", "7.1"] },
    { "id": 6, "tasks": ["5.6", "7.2", "7.3", "7.4"] },
    { "id": 7, "tasks": ["7.5"] },
    { "id": 8, "tasks": ["8"] },
    { "id": 9, "tasks": ["10"] },
    { "id": 10, "tasks": ["11.1", "11.2"] },
    { "id": 11, "tasks": ["11.3"] },
    { "id": 12, "tasks": ["11.4", "11.5"] },
    { "id": 13, "tasks": ["11.6", "11.7", "11.8", "11.9", "11.10"] },
    { "id": 14, "tasks": ["11.11"] }
  ]
}
```
