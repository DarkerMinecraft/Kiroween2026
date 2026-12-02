# Requirements Document

## Introduction

The Caregiver_Dashboard (`/caregiver`) today only reads data: it lists linked Seniors and lets the Caregiver manage Known_Contacts and Blocked_Numbers. The server actions for creating a Senior (`createSeniorProfile` in `src/app/actions/care-links.ts`), provisioning a Protection_Number (`provisionProtectionNumber` in `src/app/actions/provisioning.ts`), recording consent (`submitConsent` in `src/app/actions/consent.ts`), and subscribing to the Family_Plan (`subscribeFamilyPlan` in `src/app/actions/family-billing.ts`) already exist, but no dashboard control calls them. The Senior_Dashboard (`/senior`) is a read-only list of recent calls and Known_Contacts.

This feature makes the Caregiver_Dashboard the place where a Caregiver sets up and manages protection end to end: add a Senior, save the Senior's personal phone, buy and assign a Protection_Number, record consent, subscribe, and keep at least one Caregiver_Contact_Number saved so the live-call Alert_Call has someone to dial. It also redesigns the Senior_Dashboard with large-text, customizable preferences, and it creates the Stripe products and prices and records their ids in `.env.example`, `.env`, and `.env.production`.

The feature builds on `senior-call-shield` (accounts, Care_Links, provisioning, consent, billing, forwarding gate) and `live-call-protection` (Alert_Call to the Primary_Family_Contact, Known_Contacts, Blocked_Numbers). It reuses those actions and libraries and does not replace them.

## Glossary

- **Caregiver_Dashboard**: The `/caregiver` page and its client controls, available only to accounts with the Caregiver role.
- **Senior_Dashboard**: The `/senior` page, available to a signed-in Senior.
- **Caregiver**: A user with a CaregiverProfile.
- **Senior**: A user with a SeniorProfile whose inbound calls are screened.
- **Care_Link**: An active association between a Caregiver and a Senior, capped at 50 active links per Caregiver.
- **Personal_Number**: The Senior's real phone number, in E.164 form, to which screened calls are forwarded.
- **Protection_Number**: The SignalWire number callers dial, provisioned for one Senior and forwarding to the Personal_Number.
- **Caregiver_Contact_Number**: An E.164 phone number saved for a Caregiver that the Operator_System dials to reach that Caregiver during an Alert_Call.
- **Escalation_Target**: The number the Operator_System dials for an Alert_Call. It is the Senior's Primary_Family_Contact when one exists; otherwise it is the Caregiver_Contact_Number of an actively linked Caregiver.
- **Alert_Call**: The automated outbound call placed during a suspicious live call, defined in `live-call-protection` Requirement 11.
- **Primary_Family_Contact**: The Known_Contact flagged `isPrimary` for a Senior.
- **Setup_Checklist**: The ordered list of setup steps shown for a Senior on the Caregiver_Dashboard: Personal_Number saved, Protection_Number active, consent recorded, subscription active, Caregiver_Contact_Number saved.
- **Forwarding_Gate**: The single predicate `isForwardingActive` that requires valid consent and an allowed Subscription (or Trial_State) before forwarding is active.
- **Senior_Preferences**: Per-Senior display settings stored on the SeniorProfile: text size, contrast mode, display name, and which dashboard sections are shown.
- **Family_Plan**: The per-Senior monthly Stripe subscription.
- **Partner_Plan**: The per-member monthly Stripe subscription billed to a Partner.
- **Stripe_Setup_Script**: A script in `scripts/` that creates the Stripe products and prices and writes their ids to the environment files.
- **Env_Files**: `.env.example`, `.env`, and `.env.production` at the repository root.
- **Operator_System**: The application backend, including server actions, route handlers, and telephony webhooks.
- **SignalWire**: The telephony provider used to buy numbers and place calls.

## Requirements

### Requirement 1: Add a Senior from the Caregiver_Dashboard

**User Story:** As a Caregiver, I want to add a new Senior from the dashboard, so that I can start protecting a family member without using any other tool.

#### Acceptance Criteria

1. THE Caregiver_Dashboard SHALL display an "Add senior" form with fields for the Senior's name, email, initial password, and Personal_Number.
2. WHEN the Caregiver submits the form with valid values, THE Operator_System SHALL create the Senior account, create an active Care_Link to the Caregiver, and store the Personal_Number in E.164 form.
3. WHEN the Senior is created, THE Caregiver_Dashboard SHALL select the new Senior and display the Setup_Checklist for that Senior.
4. IF the Personal_Number cannot be normalized to E.164 using `DEFAULT_PHONE_REGION`, THEN THE Operator_System SHALL reject the request, create no account, and return an error naming the Personal_Number field.
5. IF the email already belongs to an existing account, THEN THE Operator_System SHALL reject the request, create no Care_Link, and return an error naming the email field.
6. IF the Caregiver already holds 50 active Care_Links, THEN THE Operator_System SHALL reject the request, create no account, and return the message "Maximum linked seniors reached".
7. WHEN a request fails for any reason, THE Operator_System SHALL leave no Senior account, Care_Link, or Personal_Number saved for that request.
8. THE Caregiver_Dashboard SHALL keep the values the Caregiver typed, except the password, in the form after a failed submission.

### Requirement 2: Manage the Personal_Number of a Senior

**User Story:** As a Caregiver, I want to save and change the phone my parent actually answers, so that screened calls ring the right device.

#### Acceptance Criteria

1. THE Operator_System SHALL store the Personal_Number on the SeniorProfile, independent of whether a Protection_Number exists.
2. WHEN the Caregiver saves a new Personal_Number for a linked Senior, THE Operator_System SHALL normalize it to E.164 and store it.
3. WHEN a Protection_Number is active and the Personal_Number changes, THE Operator_System SHALL update the `personalNumber` of the ProtectionNumber to the new value in the same transaction.
4. IF the Personal_Number is empty or cannot be normalized to E.164, THEN THE Operator_System SHALL reject the change and keep the previous value.
5. WHEN a request names a Senior with no active Care_Link to the requesting Caregiver, THE Operator_System SHALL reject the request and change nothing.
6. THE Caregiver_Dashboard SHALL display the saved Personal_Number in masked form on the Senior detail panel.

### Requirement 3: Provision and assign a Protection_Number

**User Story:** As a Caregiver, I want to buy and assign a phone number to my parent from the dashboard, so that calls to that number are screened and forwarded to my parent's phone.

#### Acceptance Criteria

1. WHILE a linked Senior has a saved Personal_Number and no active Protection_Number, THE Caregiver_Dashboard SHALL display a "Get protection number" control with an optional 3-digit area code field.
2. WHEN the Caregiver activates the control, THE Operator_System SHALL call `provisionProtectionNumber` with the Senior's saved Personal_Number and the supplied area code.
3. WHEN provisioning succeeds, THE Caregiver_Dashboard SHALL display the Protection_Number, its state "Active", and the Personal_Number it forwards to.
4. WHILE provisioning is in progress, THE Caregiver_Dashboard SHALL disable the control and display "Provisioning…".
5. IF the area code is not exactly 3 digits, THEN THE Operator_System SHALL reject the request before any SignalWire call.
6. IF SignalWire fails to buy or configure the number, THEN THE Caregiver_Dashboard SHALL display the failure state with the error message and a "Try again" control, and THE Operator_System SHALL store no Personal_Number on the failed ProtectionNumber record, as in `senior-call-shield` Requirement 4.
7. WHEN the Caregiver confirms a release of the Protection_Number, THE Operator_System SHALL call `releaseProtectionNumber`, and THE Caregiver_Dashboard SHALL then show the Senior as not provisioned.
8. IF SignalWire fails to release the number, THEN THE Operator_System SHALL keep the number active and THE Caregiver_Dashboard SHALL display the error.
9. THE Caregiver_Dashboard SHALL require a confirmation step before a release is submitted.
10. WHEN a Protection_Number is active for a Senior, THE Operator_System SHALL point its inbound handler at the SWML endpoint from `live-call-protection` Requirement 15.

### Requirement 4: Connect the Protection_Number to the Senior's phone

**User Story:** As a Caregiver, I want to see that the protection number is really connected to my parent's phone and be told how to finish the connection, so that I know calls will reach them.

#### Acceptance Criteria

1. THE Caregiver_Dashboard SHALL display the forwarding state of each Senior as "Active" or "Inactive" as computed by the Forwarding_Gate.
2. WHILE forwarding is inactive, THE Caregiver_Dashboard SHALL list each unmet Forwarding_Gate condition (consent missing or withdrawn, subscription missing or not allowed) next to the forwarding state.
3. WHEN a Protection_Number is active, THE Caregiver_Dashboard SHALL display the Protection_Number in a form the Caregiver can copy, together with the instruction to give that number to callers or to forward the Senior's published number to it.
4. WHEN the Caregiver activates "Send test call" for a Senior with an active Protection_Number and forwarding active, THE Operator_System SHALL place one outbound call from the Protection_Number to the Senior's Personal_Number that plays a short test message.
5. IF the Senior's forwarding is inactive, THEN THE Operator_System SHALL reject "Send test call" and return the unmet conditions.
6. THE Operator_System SHALL allow at most one test call per Senior in any 60-second period.
7. IF SignalWire rejects the test call, THEN THE Caregiver_Dashboard SHALL display the failure and THE Operator_System SHALL change no Senior state.

### Requirement 5: Record consent and subscribe from the Setup_Checklist

**User Story:** As a Caregiver, I want to finish consent and billing on the same page, so that forwarding turns on without leaving the dashboard.

#### Acceptance Criteria

1. THE Caregiver_Dashboard SHALL display the Setup_Checklist for the selected Senior with each step marked "Done" or "To do".
2. WHEN the Caregiver confirms the consent statement for a Senior with an active Protection_Number, THE Operator_System SHALL call `submitConsent` and THE Caregiver_Dashboard SHALL mark the consent step "Done".
3. WHEN the Caregiver activates "Withdraw consent", THE Operator_System SHALL call `withdrawConsent` and THE Caregiver_Dashboard SHALL show forwarding as "Inactive".
4. WHEN the Caregiver activates "Subscribe" for a Senior with no active Subscription, THE Operator_System SHALL call `subscribeFamilyPlan`.
5. WHEN the Caregiver activates "Cancel subscription", THE Caregiver_Dashboard SHALL require a confirmation step and THEN THE Operator_System SHALL call `cancelFamilyPlan`.
6. IF a billing action fails, THEN THE Caregiver_Dashboard SHALL display the error and the Subscription state SHALL remain as it was.
7. WHEN consent or Subscription state changes, THE Operator_System SHALL recompute `forwardingActive` through the Forwarding_Gate.
8. THE Caregiver_Dashboard SHALL display the Family_Plan monthly price from `STRIPE_FAMILY_PRICE_CENTS` next to the "Subscribe" control.

### Requirement 6: Require and store Caregiver_Contact_Numbers

**User Story:** As a Caregiver, I want to save my own phone number, so that the system has someone to call when my parent is on a suspicious call.

#### Acceptance Criteria

1. THE Operator_System SHALL store zero or more Caregiver_Contact_Numbers per CaregiverProfile, each unique per Caregiver, in E.164 form with an optional label of at most 50 characters.
2. THE Operator_System SHALL allow at most 5 Caregiver_Contact_Numbers per CaregiverProfile.
3. THE Caregiver_Dashboard SHALL display a Caregiver_Contact_Number form with a number field and a label field.
4. WHEN the Caregiver saves a valid number, THE Operator_System SHALL store it, and THE Caregiver_Dashboard SHALL list it with the other saved numbers.
5. IF the number cannot be normalized to E.164, THEN THE Operator_System SHALL reject it and store nothing.
6. IF the number is already saved for the Caregiver, THEN THE Operator_System SHALL reject it and keep the existing record.
7. IF the Caregiver already has 5 Caregiver_Contact_Numbers, THEN THE Operator_System SHALL reject the new number.
8. WHEN the Caregiver marks one Caregiver_Contact_Number as primary, THE Operator_System SHALL clear the primary flag on every other number of that Caregiver, so that at most one is primary.
9. WHEN the Caregiver removes a Caregiver_Contact_Number, THE Operator_System SHALL delete it, and WHEN the removed number was primary and others remain, THE Operator_System SHALL mark the oldest remaining number primary.
10. IF the Caregiver has no saved Caregiver_Contact_Number, THEN THE Caregiver_Dashboard SHALL display a warning banner at the top of every Senior detail panel stating that no one will be called during a suspicious call.
11. IF the Caregiver has no saved Caregiver_Contact_Number, THEN THE Operator_System SHALL reject `subscribeFamilyPlan` and `submitConsent` for that Caregiver's Seniors with the error code `caregiver_number_required`.
12. WHEN a Caregiver account is created through sign-up, THE sign-up flow SHALL collect one Caregiver_Contact_Number and THE Operator_System SHALL store it as the primary number.
13. WHEN a request names a Caregiver_Contact_Number of another Caregiver, THE Operator_System SHALL reject the request and change nothing.

### Requirement 7: Use the Caregiver_Contact_Number as the Alert_Call target

**User Story:** As a Caregiver, I want the alert call to reach my saved number, so that I am called even when I have not set up family contacts.

#### Acceptance Criteria

1. WHEN an Alert_Call is due and the Senior has a Primary_Family_Contact, THE Operator_System SHALL dial the Primary_Family_Contact.
2. WHEN an Alert_Call is due and the Senior has no Primary_Family_Contact, THE Operator_System SHALL dial the primary Caregiver_Contact_Number of an actively linked Caregiver.
3. WHEN more than one actively linked Caregiver has a primary Caregiver_Contact_Number, THE Operator_System SHALL dial the one whose Care_Link was created first.
4. IF the Senior has neither a Primary_Family_Contact nor a Caregiver_Contact_Number on an active Care_Link, THEN THE Operator_System SHALL place no Alert_Call and SHALL record the skipped alert on the FlaggedEvent.
5. THE Operator_System SHALL place at most one Alert_Call per Call_Session, as in `live-call-protection` Requirement 11.
6. WHEN the Caregiver activates "Send test alert" for a Senior, THE Operator_System SHALL place one call from the Senior's Protection_Number to the Escalation_Target that plays a short test message and does not offer to join any call.
7. THE Operator_System SHALL allow at most one test alert per Senior in any 60-second period.
8. THE Caregiver_Dashboard SHALL display, for each Senior, the Escalation_Target in masked form, or "None" when no Escalation_Target exists.

### Requirement 8: Manage and unlink Seniors

**User Story:** As a Caregiver, I want to see every Senior's status at a glance and remove a link I no longer need, so that the dashboard stays accurate.

#### Acceptance Criteria

1. THE Caregiver_Dashboard SHALL list every linked Senior with a status badge showing "Protected", "Setup incomplete", or "Needs attention".
2. THE Caregiver_Dashboard SHALL show "Protected" WHILE forwarding is active, "Needs attention" WHILE a Protection_Number is in the failed state or a Subscription is past due, and "Setup incomplete" otherwise.
3. WHEN the Caregiver confirms "Unlink senior", THE Operator_System SHALL call `removeCareLink` and THE Caregiver_Dashboard SHALL remove the Senior from the list.
4. THE Caregiver_Dashboard SHALL require a confirmation step before unlinking.
5. WHEN a Care_Link is removed, THE Operator_System SHALL deny that Caregiver further access to the Senior's data.
6. WHEN the Caregiver has no linked Senior, THE Caregiver_Dashboard SHALL display the "Add senior" form in place of the empty-state text.

### Requirement 9: Enforce authorization and validation on every new action

**User Story:** As a Senior, I want only my own caregiver to change my protection settings, so that nobody else can redirect my calls.

#### Acceptance Criteria

1. THE Operator_System SHALL resolve the acting Caregiver from the server session on every new Server Action and SHALL ignore any Caregiver identifier supplied by the client.
2. WHEN a new action names a Senior, THE Operator_System SHALL verify an active Care_Link through `assertCareLink` before any read or write.
3. IF the session is missing or the account does not hold the Caregiver role, THEN THE Operator_System SHALL reject the action without reading or writing Senior data.
4. THE Operator_System SHALL validate every input at the Server Action boundary and return a typed failure naming the invalid field.
5. THE Operator_System SHALL revalidate `/caregiver` after every successful mutation.
6. WHEN an action fails, THE Operator_System SHALL return a typed failure and leave the previously displayed data unchanged.
7. THE Operator_System SHALL exclude passwords, Webhook_Tokens, SignalWire credentials, and Stripe keys from every action result and log line.

### Requirement 10: Customize the Senior_Dashboard

**User Story:** As a Senior, I want a dashboard that is easy to read and set up the way I like it, so that I can follow my calls and my protection without help.

#### Acceptance Criteria

1. THE Senior_Dashboard SHALL display a protection status card showing the forwarding state, the Protection_Number, and the name and masked number of the Escalation_Target.
2. THE Senior_Dashboard SHALL display a "Today" summary with the count of calls received, screened, blocked, and flagged in the last 24 hours.
3. THE Senior_Dashboard SHALL display recent calls with a plain-language outcome label and, for flagged calls, a visible "Scam warning" label.
4. THE Operator_System SHALL store Senior_Preferences with text size (one of "normal", "large", "extra_large"), contrast mode (one of "standard", "high"), and a display name of at most 50 characters.
5. WHERE the Senior selects a text size, THE Senior_Dashboard SHALL render all text at that size on the next page load and on every later visit.
6. WHERE the Senior selects "high" contrast, THE Senior_Dashboard SHALL render with a contrast ratio of at least 7:1 for body text.
7. WHEN the Senior saves a display name, THE Senior_Dashboard SHALL greet the Senior by that name.
8. THE Senior_Dashboard SHALL let the Senior show or hide the "Known contacts" and "Recent calls" sections.
9. WHEN the Senior saves Senior_Preferences, THE Operator_System SHALL store them for the signed-in Senior only.
10. IF a Senior_Preferences value is outside the allowed set, THEN THE Operator_System SHALL reject the change and keep the stored value.
11. WHEN a Senior has no stored Senior_Preferences, THE Senior_Dashboard SHALL use text size "large", contrast mode "standard", and all sections shown.
12. THE Senior_Dashboard SHALL let the Senior add and remove Blocked_Numbers for the Senior's own account, using the same validation and storage as `live-call-protection` Requirement 2.
13. THE Senior_Dashboard SHALL display a "Call my caregiver" control that dials the Senior's Escalation_Target through SignalWire, WHILE an Escalation_Target exists.
14. THE Senior_Dashboard SHALL render a layout that stays usable at a viewport width of 320 px.
15. WHEN the Senior_Dashboard fails to load, THE Senior_Dashboard SHALL show a load-failure message without showing any other Senior's data.

### Requirement 11: Create Stripe products and prices

**User Story:** As the product owner, I want the Stripe products and prices created for me, so that Family_Plan and Partner_Plan checkout work without manual Stripe dashboard setup.

#### Acceptance Criteria

1. THE Stripe_Setup_Script SHALL create one Stripe product named "Mabel Family Plan" and one recurring monthly price on it, in USD, with `unit_amount` equal to `STRIPE_FAMILY_PRICE_CENTS` when that variable is set, and otherwise 1499 cents.
2. THE Stripe_Setup_Script SHALL create one Stripe product named "Mabel Partner Plan" and one recurring monthly per-unit price on it, in USD, with `unit_amount` equal to `STRIPE_PARTNER_PRICE_CENTS` when that variable is set, and otherwise 1299 cents.
3. IF the resolved Family_Plan amount is outside 1499 to 1999 cents, THEN THE Stripe_Setup_Script SHALL exit with an error and create no Stripe object.
4. WHEN the Stripe_Setup_Script runs and a product or price with the same `lookup_key` already exists, THE Stripe_Setup_Script SHALL reuse the existing object and create no duplicate.
5. THE Stripe_Setup_Script SHALL use the lookup keys `mabel_family_monthly` and `mabel_partner_monthly`.
6. THE Stripe_Setup_Script SHALL read `STRIPE_SECRET_KEY` from the process environment and SHALL NOT print it, any other secret, or any full Stripe customer data.
7. IF `STRIPE_SECRET_KEY` is missing, THEN THE Stripe_Setup_Script SHALL exit with a message naming the missing variable and create no Stripe object.
8. IF a Stripe API call fails, THEN THE Stripe_Setup_Script SHALL exit with a non-zero code, name the failing step, and write nothing to the Env_Files.
9. THE Stripe_Setup_Script SHALL print only the product ids, price ids, and amounts it created or reused.
10. THE Stripe_Setup_Script SHALL support a `--live` flag that is required to run against a live-mode key, and SHALL stop with an error when a live-mode key is used without the flag.
11. THE repository SHALL expose the Stripe_Setup_Script through an npm script named `stripe:setup`.

### Requirement 12: Record Stripe configuration in the Env_Files

**User Story:** As the product owner, I want the new price ids written to my environment files, so that the app and the production deployment use the same prices.

#### Acceptance Criteria

1. THE `.env.example` file SHALL contain the entries `STRIPE_FAMILY_PRICE_ID`, `STRIPE_PARTNER_PRICE_ID`, `STRIPE_FAMILY_PRICE_CENTS`, and `STRIPE_PARTNER_PRICE_CENTS`, each with a one-line comment and an empty value.
2. WHEN the Stripe_Setup_Script succeeds, THE Stripe_Setup_Script SHALL set `STRIPE_FAMILY_PRICE_ID`, `STRIPE_PARTNER_PRICE_ID`, `STRIPE_FAMILY_PRICE_CENTS`, and `STRIPE_PARTNER_PRICE_CENTS` in `.env` and in `.env.production`.
3. WHEN a variable already exists in an Env_File, THE Stripe_Setup_Script SHALL replace only that variable's value line and keep every other line unchanged.
4. WHEN a variable does not exist in an Env_File, THE Stripe_Setup_Script SHALL append it on a new line.
5. THE Stripe_Setup_Script SHALL write each Env_File through a temporary file and an atomic rename, so that an interrupted run leaves the original file intact.
6. THE Stripe_Setup_Script SHALL write a price created with a test-mode key to `.env` only and a price created with a live-mode key to `.env.production` only, because Stripe test and live price ids are not interchangeable.
7. FOR ALL Env_File contents and variable sets, parsing the file after an update SHALL return every untouched variable with its original value and every updated variable with its new value (round-trip property).
8. FOR ALL Env_File contents, running the update twice with the same values SHALL produce the same file as running it once (idempotence).
9. THE Stripe_Setup_Script SHALL print only variable names and ids it wrote and SHALL NOT print any other value read from an Env_File.
10. IF an Env_File does not exist, THEN THE Stripe_Setup_Script SHALL skip that file and print its name.
11. THE Stripe_Setup_Script SHALL read the Env_Files only to apply the update in criteria 3 and 4 and SHALL NOT log their contents.
12. THE `.env.example` file SHALL list every environment variable name introduced by this feature, and no real value.

### Requirement 13: Verify the feature

**User Story:** As a developer, I want automated tests for the new rules, so that setup, escalation, and billing config do not regress.

#### Acceptance Criteria

1. THE repository SHALL include unit tests for each new Server Action covering the authorized success path and the care-link failure path.
2. THE repository SHALL include a property-based test that, for any set of Primary_Family_Contact and Caregiver_Contact_Number states, the Escalation_Target follows Requirement 7 criteria 1 to 4.
3. THE repository SHALL include a property-based test that, for any sequence of save, set-primary, and remove operations, a Caregiver has at most 5 Caregiver_Contact_Numbers and at most one primary.
4. THE repository SHALL include the round-trip and idempotence property tests from Requirement 12 criteria 7 and 8 for the Env_File update function, using only fake values.
5. THE repository SHALL include tests of the Stripe_Setup_Script that use a mocked Stripe client and make no network call.
6. THE repository SHALL include a test that the Caregiver_Dashboard and Senior_Dashboard pages render the empty and populated states.
7. WHEN the test suite runs, THE tests SHALL use only fake phone numbers and fake keys.
8. THE repository SHALL pass `npx tsc --noEmit` and `npx eslint src scripts` after this feature is implemented.
9. WHEN the feature changes `prisma/schema.prisma`, THE implementation SHALL add a Prisma migration and SHALL tell the user to restart `npm run dev`.
