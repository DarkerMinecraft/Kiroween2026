# Requirements Document

## Introduction

Public registration for Caregiver and Partner accounts currently collects a name, email, and password (plus an optional Caregiver contact number) and signs the account in immediately. This feature makes registration collect a required phone number and verify both the email address and the phone number before the account counts as verified. Email is sent through Resend, and the verification phone number receives a one-time code by SMS through the Prelude Verify v2 API (prelude.so). The verification emails use a branded design based on the Mabel design system steering document (`.kiro/steering/design-system.md`) and the approved reference mockups in `docs/design/`.

The feature also includes a one-time, guarded wipe of all existing user data so verification can start from a clean database.

Scope notes:

- Senior accounts are created by a Caregiver with a username or placeholder email (see `src/lib/placeholder-email.ts`). They have no mailbox the Caregiver can be assumed to control, so they are outside the verification requirement.
- Verification texts move from SignalWire to Prelude. SignalWire remains in use for the call flow and is not changed by this feature.
- The Prelude Verify v2 API generates the code, chooses the delivery route and sender, enforces the verification window and the maximum number of attempts and checks, and checks the submitted code. The window length and the attempt and check limits are configured in the Prelude dashboard, not fixed by Mabel. Mabel therefore needs no 10DLC campaign, toll-free verification, sender ID, or purchased phone number for verification texts, and no SMS feature flag. Mabel requests a 6-digit code explicitly (`options.code_size` of 6) so the code form stays 6 digits.
- Prelude authenticates with a Bearer API token only (`PRELUDE_API_KEY`) and has no account identifier. The base URL is `https://api.prelude.dev`. The create call is `POST /v2/verification` with a target of type `phone_number`. A repeated create for the same number inside the verification window is a retry and returns the same verification id. The check call is `POST /v2/verification/check` and identifies the verification by target (phone number) and code, not by verification id.
- Prelude concepts without a Surge equivalent: there is no `already_verified` check result (a successful check ends the window, so a repeated check returns `expired_or_not_found`), no `opted_out` error (a number Prelude will not text is reported as a create response with status `blocked` and a `reason`), and no per-verification-id check. Where this document adapts a Surge-era requirement for these differences, the criterion says so.
- Verification texts do not require Prelude webhooks. Prelude signs webhooks with RSASSA-PSS (SHA-256), so webhook handling is optional and, if enabled, verifies that signature.
- Credentials are read from environment variables only. New variable names are added to `.env.example` without values.

## Glossary

- **Registration_Service**: The server-side registration logic in `src/app/actions/auth.ts` that creates accounts through Better Auth.
- **Account**: A Better Auth `User` row together with its role profile (`CaregiverProfile` or `PartnerProfile`) created by public registration.
- **Verification_Phone_Number**: The phone number entered at registration, normalized to E.164, that receives the SMS code. It is stored on the `User` record.
- **Email_Verification**: The process that proves the registrant controls the email address, using a single-use link or code sent by email.
- **Phone_Verification**: The process that proves the registrant controls the Verification_Phone_Number, using a one-time numeric code sent by SMS.
- **Verification_Code**: A 6-digit numeric one-time code generated and sent by Prelude and used for Phone_Verification.
- **Verification_Token**: A single-use, unguessable token embedded in an Email_Verification link.
- **Email_Sender**: The component that sends transactional email through the Resend API.
- **SMS_Sender**: The component that creates and checks verifications through the Prelude Verify v2 API.
- **Prelude_Verification**: A Prelude verification (id prefix `vrf_`) opened for one Verification_Phone_Number. The create response carries a status of `success` (new window), `retry` (new attempt in the existing window), `challenged`, `blocked`, or `shadow_blocked`. Mabel tracks its own local status of `pending`, `verified`, `superseded`, `exhausted`, or `expired`.
- **Verification_Window**: The Prelude time span that starts when a Prelude_Verification is created. Repeated creates for the same number inside the window are retries. The window ends when the code is checked successfully, the maximum attempts or checks are reached, or the window expires.
- **Email_Template**: The HTML and plain-text rendering of a transactional email.
- **Design_System**: The Mabel design system defined in `.kiro/steering/design-system.md`, including its tokens, type rules, and the reference mockups in `docs/design/`.
- **Verified_Account**: An Account whose email and Verification_Phone_Number are both verified.
- **Verification_Gate**: The server-side check that blocks access to dashboards for an Account that is not a Verified_Account.
- **Data_Wipe_Script**: The one-time script that deletes all user data from the database.
- **Target_Database**: The database identified by `DATABASE_URL` when the Data_Wipe_Script runs.
- **Wipe_Confirmation**: The explicit confirmation input the operator must supply before the Data_Wipe_Script deletes data.

## Requirements

### Requirement 1: Collect a phone number at registration

**User Story:** As a Caregiver or Partner registering for Mabel, I want to enter my phone number with my other details, so that my phone can be verified along with my email.

#### Acceptance Criteria

1. THE Registration_Service SHALL require a phone number for every public registration of a Caregiver or Partner Account.
2. WHEN a phone number is submitted, THE Registration_Service SHALL normalize the phone number to E.164 using `DEFAULT_PHONE_REGION` for numbers without a country code.
3. IF the submitted phone number cannot be normalized to E.164, THEN THE Registration_Service SHALL return a field error on `phoneNumber` with the message "Enter a valid phone number" and create no Account.
4. IF the submitted phone number is empty, THEN THE Registration_Service SHALL return a field error on `phoneNumber` with the message "Phone number is required" and create no Account.
5. IF the normalized phone number is already stored as the Verification_Phone_Number of a Verified_Account, THEN THE Registration_Service SHALL return a field error on `phoneNumber` with the message "This phone number is already registered" and create no Account.
6. WHEN a Caregiver registers, THE Registration_Service SHALL store the normalized phone number as both the Verification_Phone_Number and the primary Caregiver contact number in one atomic write.
7. THE Registration_Service SHALL store the Verification_Phone_Number on the `User` record with a verified flag that defaults to false.
8. THE sign-up form SHALL present a phone number input labelled "Phone number" in the registration form for both the Caregiver and Partner roles.

### Requirement 2: Send and verify the email address

**User Story:** As a registrant, I want to confirm my email address from a message sent to my inbox, so that Mabel knows the address belongs to me.

#### Acceptance Criteria

1. WHEN an Account is created by public registration, THE Email_Sender SHALL send one verification email to the registered address through Resend.
2. THE Email_Sender SHALL read the Resend API key and the from-address from environment variables and SHALL NOT include either value in logs or client responses.
3. THE Email_Sender SHALL generate each Verification_Token with at least 128 bits of cryptographically secure randomness.
4. THE Registration_Service SHALL store only a hash of each Verification_Token and SHALL set the token to expire 24 hours after creation.
5. WHEN a registrant opens a valid, unexpired Verification_Token link, THE Registration_Service SHALL mark the email as verified on the `User` record and invalidate the token.
6. IF a Verification_Token is expired, already used, or unknown, THEN THE Registration_Service SHALL show a message that the link is invalid or expired and offer a resend action, and SHALL NOT change the Account.
7. WHEN a registrant requests a new verification email, THE Email_Sender SHALL invalidate earlier unused tokens for that Account and send one new email.
8. IF the Resend API returns an error or the request times out after 10 seconds, THEN THE Registration_Service SHALL keep the Account, record the failure without the token or API key, and show the registrant a resend option with the message "We could not send the email. Try again."
9. WHEN a Verification_Token link for an already verified email is opened, THE Registration_Service SHALL show a confirmation that the email is already verified and SHALL NOT issue a new token.

### Requirement 3: Send and verify the phone number by SMS

**User Story:** As a registrant, I want to confirm my phone number with a code sent by text message, so that Mabel can reach me during a scam alert.

#### Acceptance Criteria

1. WHERE Prelude verification is configured, THE SMS_Sender SHALL create one Prelude_Verification for the Verification_Phone_Number after the Account is created.
2. THE SMS_Sender SHALL create each Prelude_Verification with `POST https://api.prelude.dev/v2/verification` and a JSON body containing `target` with `type` `phone_number` and `value` in E.164 format and `options.code_size` of 6, authenticating with the header `Authorization: Bearer <PRELUDE_API_KEY>`.
3. THE Registration_Service SHALL store the Prelude_Verification id (`vrf_...`), its local status, and its creation time for the Account, and SHALL NOT store or log the Verification_Code, which Prelude generates and holds.
4. THE Prelude_Verification SHALL expire when its Verification_Window ends, as enforced by Prelude. The window length is configured in the Prelude dashboard and is not fixed by Mabel (adapted: Surge enforced a fixed 10 minutes).
5. WHEN a registrant submits a 6-digit Verification_Code, THE SMS_Sender SHALL check the code with `POST https://api.prelude.dev/v2/verification/check` and a JSON body containing `target` (the Account's Verification_Phone_Number) and `code`, and WHEN Prelude returns the status `success`, THE Registration_Service SHALL mark the Verification_Phone_Number as verified. WHEN the Verification_Phone_Number is already verified, THE Registration_Service SHALL report success and make no Prelude request (adapted: Prelude checks by target, not by verification id, and has no `already_verified` result, so the already-verified case is answered from Mabel's own record).
6. IF Prelude returns the check status `failure` or `expired_or_not_found`, or any other status that is not `success`, THEN THE Registration_Service SHALL return the message "That code is incorrect or has expired" and SHALL NOT change the Account.
7. IF Prelude returns a 429 `too_many_checks` error for a check (adapted: replaces the Surge `exhausted` result after 3 incorrect attempts; the limit is configured in the Prelude dashboard), THEN THE Registration_Service SHALL mark that Prelude_Verification as exhausted, tell the registrant to request a new code, SHALL NOT submit further checks against it, and SHALL allow a new send after the number of seconds in the `Retry-After` header, which is the time left in the Verification_Window.
8. WHEN a registrant requests a new Verification_Code, THE Registration_Service SHALL create a Prelude_Verification for the same number, which Prelude treats as a retry inside an open Verification_Window and as a new verification otherwise, SHALL record a new local verification row and mark the earlier row superseded when the returned verification id differs, SHALL reuse the existing local row when Prelude returns the same verification id, and SHALL accept at most 3 sends per Verification_Phone_Number in any 60-minute period.
9. IF a registrant requests a send beyond the limit, THEN THE Registration_Service SHALL reject the request with the message "Too many codes requested. Try again later." and SHALL NOT call Prelude.
10. IF Prelude returns a 429 error with the code `rate_limited`, `premature_retry`, `too_many_attempts`, or `too_many_checks` for a create, THEN THE Registration_Service SHALL show the registrant the message "Please wait a moment before requesting another code." and SHALL allow a resend after the number of seconds in the `Retry-After` header.
11. IF Prelude returns a create response with the status `blocked` or `challenged`, THEN THE Registration_Service SHALL show the registrant the fixed message "We can't text this number. Verify with email or contact support.", SHALL offer the email path and a support contact instead of retrying, and SHALL record only the Prelude `reason` code. WHEN Prelude returns the status `shadow_blocked`, THE Registration_Service SHALL treat the response as `success`, because Prelude does not enforce the block in that mode. (Adapted: Surge `opted_out` returned a provider message, and Prelude documents no opt-out error or message.)
12. IF Prelude returns any other error or the request times out after 10 seconds, THEN THE SMS_Sender SHALL report a typed failure, THE Registration_Service SHALL keep the Account, and the registrant SHALL see a resend option with the message "We could not send the text. Try again."
13. WHILE Prelude verification is not configured, THE Registration_Service SHALL show the registrant that phone verification is pending, SHALL keep the Verification_Phone_Number unverified, and SHALL make no Prelude request.
14. THE SMS_Sender SHALL log only the Prelude_Verification id and the check status, and SHALL NOT log the Verification_Code or the full phone number.
15. THE Registration_Service SHALL NOT use SignalWire for verification texts, and the SignalWire call-flow code SHALL remain unchanged.
16. WHERE a Prelude webhook endpoint is enabled, THE Registration_Service SHALL verify each request using the `X-Webhook-Signature` header, whose value is `rsassa-pss-sha256=` followed by a Base64URL RSASSA-PSS signature with SHA-256 and MGF1 with SHA-256 over the raw request body bytes, verified with the PEM public key in `PRELUDE_WEBHOOK_SECRET` and automatic salt-length detection, and SHALL reject requests that have no signature header, a malformed signature, or a signature that does not verify.

### Requirement 4: Verification gate and sign-in behavior

**User Story:** As a product owner, I want accounts to be fully verified before use, so that every Caregiver and Partner has a reachable email and phone.

#### Acceptance Criteria

1. WHEN registration succeeds, THE Registration_Service SHALL redirect the registrant to a verification page that shows the status of the email and the phone number, instead of the dashboard.
2. WHILE an Account is not a Verified_Account, THE Verification_Gate SHALL redirect requests for the Caregiver and Partner dashboards to the verification page.
3. WHEN both the email and the Verification_Phone_Number are verified, THE Registration_Service SHALL route the Account to its role dashboard using the existing role routing.
4. WHEN an unverified registrant signs in, THE Registration_Service SHALL redirect the registrant to the verification page and allow resend of the email and the SMS code from that page.
5. THE Verification_Gate SHALL evaluate verification state on the server from the database on each dashboard request and SHALL NOT rely on a client-side cookie or flag.
6. THE Verification_Gate SHALL exempt Senior Accounts created by a Caregiver from the email and phone verification requirement.
7. IF the Verification_Gate cannot read the verification state because of a database failure, THEN THE Verification_Gate SHALL deny dashboard access and show the generic message "Something went wrong. Please try again."

### Requirement 5: Branded verification email design

**User Story:** As a registrant, I want the verification email to look like part of Mabel, so that I recognize it as genuine and can act on it easily.

#### Acceptance Criteria

1. THE Email_Template SHALL use the Design_System color tokens ink `#0F1F35`, navy `#1E3A5F`, paper `#F8F4EC`, card `#FFFDF8`, line `#E4DCCB`, muted `#5B6474`, body `#3D4656`, and lamp `#F2B33D` as inline styles.
2. THE Email_Template SHALL set headings in Fraunces weight 500 with a serif fallback stack and set body text in Instrument Sans with a sans-serif fallback stack.
3. THE Email_Template SHALL render the primary call to action as a pill-shaped button with navy background, white text, and a minimum height of 44px.
4. THE Email_Template SHALL include the amber line lamp motif and a monospace label in JetBrains Mono with a monospace fallback stack for the eyebrow text.
5. THE Email_Template SHALL contain no gradient backgrounds, no emoji, and no left-border accent cards, in line with the Design_System rules.
6. THE Email_Template SHALL render without horizontal scrolling at a viewport width of 375px.
7. THE Email_Template SHALL provide a plain-text alternative that contains the verification link and the expiry time.
8. THE Email_Template SHALL meet a 4.5:1 text contrast ratio for body and muted text against its background.
9. THE Email_Template SHALL set a descriptive `alt` attribute on every image and SHALL render the full message without requiring images to load.
10. THE Email_Template SHALL include the link expiry of 24 hours, a line telling the recipient to ignore the email if the recipient did not register, and the product name "Mabel".
11. WHERE the registration phone number appears in an email, THE Email_Template SHALL show only the last 4 digits of the number.
12. THE Email_Template SHALL be implemented as a pure function that takes the recipient name, the link, and the expiry and returns the subject, HTML, and plain-text bodies.
13. WHEN an Email_Template is rendered with a recipient name containing HTML special characters, THE Email_Template SHALL escape the characters in the HTML body.

### Requirement 6: Welcome email after verification

**User Story:** As a newly verified user, I want a short confirmation email, so that I know my account is ready and what to do next.

#### Acceptance Criteria

1. WHEN an Account becomes a Verified_Account, THE Email_Sender SHALL send one welcome email using the same Design_System template layout as the verification email.
2. THE Email_Template for the welcome email SHALL include a link to the role dashboard built from `APP_BASE_URL`.
3. IF sending the welcome email fails, THEN THE Registration_Service SHALL keep the Account verified and record the failure without exposing it to the registrant.

### Requirement 7: Security of verification flows

**User Story:** As a product owner, I want verification endpoints to resist abuse, so that attackers cannot enumerate accounts or spam recipients.

#### Acceptance Criteria

1. THE Registration_Service SHALL compare submitted Verification_Tokens against stored hashes using a constant-time comparison.
2. WHEN a resend is requested for an email address, THE Registration_Service SHALL accept at most 3 email sends per Account in any 60-minute period.
3. THE verification pages and actions SHALL require the registrant to hold a session for the Account being verified.
4. IF a verification request carries a session for a different Account than the target, THEN THE Registration_Service SHALL reject the request without changing either Account.
5. THE Registration_Service SHALL NOT include Verification_Tokens, Verification_Codes, the Resend API key, the Prelude API key, or the Prelude webhook key in logs, error messages, or client responses.
6. THE Registration_Service SHALL set the Verification_Token link to use `APP_BASE_URL` as its origin.

### Requirement 8: Configuration

**User Story:** As a developer, I want the new settings documented and validated, so that I can configure the feature without reading the code.

#### Acceptance Criteria

1. THE `.env.example` file SHALL list the variables `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `PRELUDE_API_KEY` and `PRELUDE_WEBHOOK_SECRET` with comments and no values, and SHALL NOT list an SMS feature flag or a SignalWire sending number for verification.
2. IF the Resend API key or from-address is missing when an email send is attempted, THEN THE Email_Sender SHALL return a typed configuration failure naming the missing variable and SHALL NOT make a network request.
3. IF `PRELUDE_API_KEY` is missing when a verification create or check is attempted, THEN THE SMS_Sender SHALL return a typed configuration failure naming `PRELUDE_API_KEY` and SHALL NOT make a network request.
4. WHERE the Prelude webhook endpoint is enabled and `PRELUDE_WEBHOOK_SECRET` is missing, THE Registration_Service SHALL reject incoming Prelude webhook requests and record a configuration failure naming the missing variable.

### Requirement 9: One-time wipe of all user data

**User Story:** As the project owner, I want to delete every user and related record once, so that registration with verification starts from a clean database.

#### Acceptance Criteria

1. WHEN the Data_Wipe_Script is run with a valid Wipe_Confirmation, THE Data_Wipe_Script SHALL delete all rows in the `user` table and all rows that depend on them, including sessions, accounts, verification records, caregiver, senior, and partner profiles, care links, protection numbers, contacts, blocked numbers, call sessions, call records, call reports, flagged events, consent records, billing accounts, subscriptions, partner memberships, and senior preferences.
2. THE Data_Wipe_Script SHALL run all deletions in one database transaction so that a failure leaves the data unchanged.
3. THE Data_Wipe_Script SHALL require the operator to pass an explicit confirmation flag and to type the name of the Target_Database before any deletion.
4. IF the Wipe_Confirmation is missing or does not match the Target_Database name, THEN THE Data_Wipe_Script SHALL exit with a non-zero status and delete no data.
5. WHEN the Data_Wipe_Script starts, THE Data_Wipe_Script SHALL print the Target_Database host and name with the password omitted, and the row count of each table to be deleted, before it asks for confirmation.
6. IF the Target_Database host is not `localhost`, `127.0.0.1`, or the Docker Compose database host, THEN THE Data_Wipe_Script SHALL refuse to run unless the operator also passes a separate flag that names the remote target explicitly.
7. IF the environment indicates production, THEN THE Data_Wipe_Script SHALL refuse to run unless the operator passes the remote-target flag and a second confirmation phrase.
8. THE Data_Wipe_Script SHALL NOT run automatically from `npm install`, `postinstall`, build, deploy, CI, Docker startup, or application startup.
9. WHEN the Data_Wipe_Script completes, THE Data_Wipe_Script SHALL print the number of rows deleted per table and confirm that the `user` table is empty.
10. THE Data_Wipe_Script SHALL keep non-user reference data, including `retention_config` and `processed_webhook_event`, unless the operator passes an explicit flag to include them.
11. THE Data_Wipe_Script SHALL support a dry-run mode that prints the row counts and makes no changes.
12. THE Data_Wipe_Script SHALL NOT read, print, or log `.env` file contents other than through the process environment already loaded for the application.

### Requirement 10: Testability of verification logic

**User Story:** As a developer, I want the verification logic covered by automated tests, so that regressions in registration are caught.

#### Acceptance Criteria

1. FOR ALL generated names, links, and expiries, THE Email_Template SHALL produce HTML in which every inline hex color is one of the Design_System tokens.
2. FOR ALL generated recipient names, THE Email_Template SHALL produce HTML that contains no unescaped `<` or `>` characters from the name.
3. FOR ALL valid phone number inputs, normalizing the stored E.164 value a second time SHALL return the same E.164 value (idempotence).
4. FOR ALL Prelude check statuses, THE Registration_Service SHALL mark the Verification_Phone_Number as verified only for the status `success`.
5. FOR ALL sequences of resend requests, THE Registration_Service SHALL never allow more than 3 sends per phone number or per Account in one 60-minute window.
6. THE test suite SHALL replace the Resend and Prelude network calls with fakes and SHALL send no real email or SMS.
7. THE test suite SHALL run the Data_Wipe_Script against a fake or isolated database and SHALL NOT run it against the database named by `DATABASE_URL` in `.env`.
