# Requirements Document

## Introduction

Mabel has public Terms of Service and Privacy Policy pages (`/terms`, `/privacy`, facts in `src/lib/legal.ts`) and a Stripe-backed Family_Plan and Partner billing model. Signed-in users have no place to manage their account, privacy choices or billing. Three gaps exist today:

- The sign-up form only states that creating an account implies agreement to the Terms and Privacy Policy. No acceptance is recorded, and there is no policy version to compare against when the documents change.
- The Privacy Policy promises access, portability, correction, deletion, consent withdrawal and account closure, but users can only exercise these by email. The only in-app consent control is the Senior call-forwarding consent (`ConsentRecord`).
- Subscription cancellation exists only as the per-Senior `cancelFamilyPlan` action. It cancels immediately, offers no confirmation of the end date, and does not cover prepaid unassigned seats or the Partner plan.

This feature adds a role-agnostic Settings area for Caregivers, Seniors and Partners. It covers account details, recorded acceptance of the Terms and Privacy Policy, consent and privacy choices, data export, account and data deletion, and subscription cancellation through Stripe. It reuses the existing Better Auth sessions, role resolution (`requireRole` / `resolveRole`), Stripe wrapper (`src/lib/stripe.ts`), webhook reconciler (`/api/billing/webhook`) and forwarding gate (`isForwardingActive`).

Scope boundaries:
- Cookie banners are out of scope. The Privacy Policy states that only strictly necessary cookies are used.
- Editing the legal text itself is out of scope. This feature reads `LEGAL_LAST_UPDATED` and the policy pages.
- Changing the price, plan structure or Stripe Checkout flow is out of scope.
- Email change and password change are out of scope for this feature.

## Glossary

- **Settings_Page**: The authenticated page at `/settings` available to every role.
- **Settings_Service**: The server-side logic behind the Settings_Page that reads and mutates account, acceptance, export, deletion and cancellation state.
- **User**: A signed-in Better Auth account that owns exactly one CaregiverProfile, SeniorProfile or PartnerProfile.
- **Account_Holder**: A User whose role is Caregiver or Partner.
- **Senior**: A User whose role is Senior. A Senior is the data subject of call data linked to the Senior's SeniorProfile.
- **Caregiver**: An Account_Holder who manages linked Seniors through active Care_Links and owns a Billing_Account.
- **Partner**: An Account_Holder who enrolls Seniors through Partner_Memberships and owns a Billing_Account.
- **Legal_Version**: The value of `LEGAL_LAST_UPDATED` (ISO date) at a given time, which identifies the current edition of both the Terms and the Privacy Policy.
- **Acceptance_Record**: A stored record of one User accepting a specific Legal_Version, with the UTC timestamp and the document set accepted (Terms of Service and Privacy Policy).
- **Current_Acceptance**: An Acceptance_Record whose Legal_Version equals the current Legal_Version.
- **Consent_Record**: The existing `ConsentRecord` of a Senior to call forwarding and screening.
- **Forwarding_Gate**: The existing `isForwardingActive` predicate combining valid consent and subscription state.
- **Subscription**: The existing `Subscription` row mirroring a Stripe subscription. It is a Family_Plan subscription assigned to a Senior, a prepaid unassigned seat owned by a Billing_Account, or a Partner per-member subscription.
- **Billing_Account**: The existing `BillingAccount` binding a Caregiver or Partner to a Stripe customer.
- **Cancellation_Request**: A User's request, made in the Settings_Page, to stop a Subscription from renewing.
- **Period_End**: The end of the billing period already paid for, as reported by Stripe (`current_period_end` of the subscription item).
- **Data_Export**: A machine-readable JSON file containing the personal data Mabel holds about the requesting User.
- **Account_Deletion**: Permanent removal of a User and the data rooted at that User, plus release of external resources owned by that User.
- **Protection_Number**: The existing SignalWire number provisioned for a Senior.
- **Recent_Auth_Check**: Proof that the User re-entered the account password within the last 5 minutes. It is required before Account_Deletion.
- **Audit_Event**: A stored record of a sensitive settings action containing the User id, action type, UTC timestamp and outcome, and no secrets or full phone numbers.

## Requirements

### Requirement 1: Settings page access and navigation

**User Story:** As a signed-in user, I want one settings page reachable from my dashboard, so that I can manage my account, privacy and billing without emailing support.

#### Acceptance Criteria

1. THE Settings_Page SHALL be served at `/settings` for the Caregiver, Senior and Partner roles.
2. IF a request for `/settings` has no valid session, THEN THE Settings_Service SHALL redirect the request to `/login?from=/settings`.
3. IF a signed-in account has no role profile, THEN THE Settings_Service SHALL redirect the request to `/post-auth`.
4. THE Caregiver dashboard, Senior dashboard and Partner dashboard SHALL each display a link to the Settings_Page in the page header next to the sign-out control.
5. THE Settings_Page SHALL display the sections Account, Legal and consent, Your data, and, for Account_Holders, Billing.
6. THE Settings_Page SHALL render without horizontal scrolling at a viewport width of 375 pixels, with every interactive control at least 44 pixels tall.
7. WHILE the signed-in User is a Senior, THE Settings_Page SHALL size text with the Senior's saved text-size and contrast preferences.
8. THE Settings_Service SHALL derive the acting User and role from the server-side session on every request and ignore any user id or role supplied by the client.

### Requirement 2: Account overview

**User Story:** As a user, I want to see the details Mabel holds for my account, so that I can check them and know which role I have.

#### Acceptance Criteria

1. THE Settings_Page SHALL display the User's name, role, sign-in identifier (email or username), and account creation date.
2. WHERE the User's email is a placeholder address generated for a username-only Senior, THE Settings_Page SHALL display the username and omit the placeholder email.
3. WHERE the User has a verification phone number, THE Settings_Page SHALL display that number masked to its last 4 digits.
4. THE Settings_Page SHALL display the verification status of the User's email and phone number.
5. WHILE the signed-in User is a Caregiver, THE Settings_Page SHALL display the count of active Care_Links.
6. WHILE the signed-in User is a Partner, THE Settings_Page SHALL display the count of active Partner_Memberships.

### Requirement 3: Record acceptance of Terms and Privacy Policy

**User Story:** As the operator, I want a recorded acceptance of the current Terms and Privacy Policy for each user, so that Mabel can show which version each user agreed to.

#### Acceptance Criteria

1. WHEN an Account_Holder completes registration through `registerAccount`, THE Settings_Service SHALL create an Acceptance_Record with the current Legal_Version and the registration timestamp in UTC.
2. WHEN a Caregiver creates a Senior account, THE Settings_Service SHALL create an Acceptance_Record for the new Senior with the current Legal_Version, and SHALL mark the acceptance as made on the Senior's behalf by the Caregiver.
3. THE Settings_Service SHALL store each Acceptance_Record with the User id, Legal_Version, UTC timestamp and document set, and SHALL keep earlier Acceptance_Records when a new one is added.
4. THE Settings_Page SHALL display the Legal_Version and acceptance date of the User's most recent Acceptance_Record.
5. THE Settings_Page SHALL display links to the Terms of Service and the Privacy Policy that open in a new tab, each with the date the document was last updated.
6. WHEN the User opens the Settings_Page and no Current_Acceptance exists, THE Settings_Page SHALL display a notice naming the changes date and offering an "Accept updated Terms and Privacy Policy" action.
7. WHEN the User chooses the accept action, THE Settings_Service SHALL create an Acceptance_Record for the current Legal_Version and the Settings_Page SHALL remove the notice.
8. IF the accept action is submitted twice for the same Legal_Version, THEN THE Settings_Service SHALL keep exactly one Acceptance_Record for that User and Legal_Version.
9. IF the Acceptance_Record write fails during registration, THEN THE Settings_Service SHALL roll back the registration the same way it handles a profile-write failure and return the generic failure message.

### Requirement 4: Re-acceptance after a legal update

**User Story:** As the operator, I want users to confirm updated legal documents when the version changes, so that acceptance stays current.

#### Acceptance Criteria

1. WHILE no Current_Acceptance exists for the signed-in User, THE Caregiver dashboard, Senior dashboard and Partner dashboard SHALL display a banner linking to the Settings_Page acceptance action.
2. WHILE no Current_Acceptance exists for the signed-in User, THE Settings_Service SHALL keep the dashboards, call screening and forwarding operating without interruption.
3. WHEN a Legal_Version changes, THE Settings_Service SHALL treat every earlier Acceptance_Record as not current without modifying or deleting it.
4. WHERE the signed-in User is a Senior whose Caregiver accepted on the Senior's behalf, THE Settings_Page SHALL show the Senior the acceptance made on the Senior's behalf and offer the same accept action.

### Requirement 5: Senior consent to call screening

**User Story:** As a Senior, I want to see and withdraw my consent to call screening from my settings, so that I control whether Mabel analyzes my calls.

#### Acceptance Criteria

1. WHILE the signed-in User is a Senior, THE Settings_Page SHALL display the Senior's consent status (given with date, withdrawn, or not given) read from the Consent_Record.
2. WHEN a Senior with a non-withdrawn Consent_Record chooses "Withdraw consent" and confirms, THE Settings_Service SHALL call `withdrawConsent` for the Senior's own SeniorProfile id and recompute the Forwarding_Gate.
3. WHEN consent withdrawal succeeds, THE Settings_Page SHALL state that calls to the public number are no longer connected to the Senior and that past processing is not affected.
4. THE Settings_Service SHALL accept a consent withdrawal only for the SeniorProfile that belongs to the signed-in Senior.
5. WHILE the signed-in User is a Caregiver, THE Settings_Page SHALL display the consent status of each linked Senior as read-only and SHALL NOT offer a withdraw action for a Senior's consent.
6. IF a withdrawal is requested for a Senior that has no Consent_Record, THEN THE Settings_Service SHALL return a failure result and change no data.
7. WHEN consent has been withdrawn, THE Settings_Page SHALL direct the Senior to the dashboard consent control to give consent again.

### Requirement 6: Data export

**User Story:** As a user, I want to download the personal data Mabel holds about me, so that I can exercise my right of access and portability.

#### Acceptance Criteria

1. WHEN the User chooses "Download my data", THE Settings_Service SHALL return a single JSON file containing the User's Data_Export.
2. THE Data_Export SHALL include the user profile (name, email or username, role, creation date, verification status), the Acceptance_Records, the contact numbers, preferences, and the subscription status and plan identifiers owned by the User.
3. WHILE the User is a Senior, THE Data_Export SHALL include the Senior's Consent_Record, known contacts, blocked numbers, Call_Records within the retention window, and each call's report summary and flagged sentences.
4. WHILE the User is a Caregiver, THE Data_Export SHALL include the User's contact numbers and the list of linked Seniors by display name, and SHALL exclude those Seniors' call records.
5. THE Data_Export SHALL exclude password hashes, session tokens, verification codes, Stripe secret identifiers other than the customer and subscription ids, and provider API credentials.
6. THE Data_Export SHALL include the generation timestamp in UTC and the current Legal_Version.
7. THE Settings_Service SHALL include in the Data_Export only data belonging to the signed-in User and, for a Senior, that Senior's own SeniorProfile.
8. WHEN the Data_Export is generated, THE Settings_Service SHALL return it with a `Content-Disposition` attachment filename containing the generation date and a `Cache-Control: no-store` header.
9. WHEN the Data_Export is generated, THE Settings_Service SHALL create an Audit_Event with the action type `data_export`.
10. IF a User requests more than 5 exports within one hour, THEN THE Settings_Service SHALL reject the request with a message stating when the next export is allowed.
11. IF generating the Data_Export fails, THEN THE Settings_Service SHALL return an error message without partial file content.
12. FOR ALL valid Data_Export objects, serializing to JSON then parsing then serializing SHALL produce an equivalent document (round-trip property).

### Requirement 7: Account deletion

**User Story:** As a user, I want to delete my account and data, so that I can leave Mabel and have my personal data removed as the Privacy Policy promises.

#### Acceptance Criteria

1. THE Settings_Page SHALL display a "Delete my account" section that lists what will be deleted, what is kept by law, and that the action cannot be undone.
2. WHEN the User starts Account_Deletion, THE Settings_Service SHALL require the User to type the confirmation phrase `DELETE` and to pass a Recent_Auth_Check.
3. IF the confirmation phrase is wrong or the Recent_Auth_Check fails, THEN THE Settings_Service SHALL reject the request and delete nothing.
4. WHEN Account_Deletion is confirmed for a Caregiver, THE Settings_Service SHALL cancel every Subscription owned by the Caregiver's Billing_Account in Stripe before deleting any local data.
5. WHEN Account_Deletion is confirmed for a Partner, THE Settings_Service SHALL cancel the Partner Subscription in Stripe before deleting any local data.
6. WHEN Account_Deletion is confirmed for a Senior, THE Settings_Service SHALL release the Senior's Protection_Number through the existing provisioning release flow before deleting the Senior's data.
7. WHEN a Caregiver is deleted, THE Settings_Service SHALL deactivate the Caregiver's Care_Links and SHALL leave each linked Senior's account, Consent_Record and call data in place.
8. IF deleting a Caregiver would leave a linked Senior without any active Caregiver, THEN THE Settings_Page SHALL warn the User before confirmation and list the affected Seniors by display name.
9. WHEN a Senior is deleted, THE Settings_Service SHALL delete the Senior's profile, Consent_Record, known contacts, blocked numbers, preferences, Call_Records, reports and flagged events.
10. WHEN a Partner is deleted, THE Settings_Service SHALL deactivate the Partner_Memberships and SHALL leave the enrolled Seniors' accounts in place with forwarding re-gated.
11. WHEN Account_Deletion completes, THE Settings_Service SHALL delete the User row and cascade to sessions, accounts, verification records and send logs, and SHALL clear the role hint cookie.
12. WHEN Account_Deletion completes, THE Settings_Service SHALL redirect the browser to the landing page with a confirmation message.
13. IF a Stripe cancellation or a Protection_Number release fails, THEN THE Settings_Service SHALL stop, delete no local data, keep the account usable, and show a message that tells the User to retry or contact the privacy mailbox.
14. THE Settings_Service SHALL keep billing records the Privacy Policy says are retained for tax and accounting law, limited to Stripe ids, plan, amounts and dates, and SHALL store no name, email or phone number with them.
15. WHEN Account_Deletion completes, THE Settings_Service SHALL create an Audit_Event with the action type `account_deleted` that stores the deleted User id and no other personal data.
16. WHEN Account_Deletion is requested for a Caregiver who is the only Caregiver of a Senior created by that Caregiver, THE Settings_Page SHALL offer the choice to also delete that Senior's account.
17. THE Settings_Service SHALL run the local data deletion in a single database transaction so that a failure leaves no partially deleted account.

### Requirement 8: Billing overview

**User Story:** As a Caregiver or Partner, I want to see my subscriptions and their status in settings, so that I know what I pay for and when it ends.

#### Acceptance Criteria

1. WHILE the signed-in User is a Caregiver, THE Settings_Page SHALL list every Subscription on the Caregiver's Billing_Account, including prepaid unassigned seats.
2. WHILE the signed-in User is a Partner, THE Settings_Page SHALL display the Partner Subscription with its billed quantity.
3. THE Settings_Page SHALL display for each Subscription the plan name, the monthly price snapshot when known, the state (active, past due, canceled, incomplete, trial), the assigned Senior's display name or "Unassigned seat", and the next renewal date or Period_End.
4. WHERE a Subscription has a scheduled cancellation, THE Settings_Page SHALL display "Ends on" followed by the Period_End date instead of a renewal date.
5. WHERE the User has no Subscription, THE Settings_Page SHALL state that no subscription exists and link to the dashboard flow for adding protection.
6. WHILE the signed-in User is a Senior, THE Settings_Page SHALL omit the Billing section and SHALL state which Caregiver or Partner pays for the Senior's protection when that is known.
7. THE Settings_Service SHALL return only Subscriptions owned by the signed-in User's Billing_Account.
8. IF reading the Period_End from Stripe fails, THEN THE Settings_Page SHALL display the locally stored state and a notice that the end date could not be loaded.

### Requirement 9: Cancel a subscription

**User Story:** As a Caregiver or Partner, I want to cancel a subscription myself in settings, so that I stop being charged without contacting support.

#### Acceptance Criteria

1. WHILE a Subscription is in the active, trial or past due state and has no scheduled cancellation, THE Settings_Page SHALL display a "Cancel subscription" action for that Subscription.
2. WHEN the User chooses "Cancel subscription", THE Settings_Page SHALL show a confirmation that states the Period_End date, that protection continues until then, what stops after that date, and that no refund is given for the remaining period unless the Terms provide one.
3. WHEN the User confirms a Cancellation_Request, THE Settings_Service SHALL ask Stripe to cancel the subscription at the end of the current period.
4. WHEN Stripe accepts the Cancellation_Request, THE Settings_Page SHALL display the Subscription as "Ends on" the Period_End date and SHALL NOT change the local subscription state before the Stripe webhook reports it.
5. WHEN Stripe sends `customer.subscription.deleted` at Period_End, THE webhook reconciler SHALL set the local state to canceled and re-gate forwarding for each affected Senior.
6. IF Stripe rejects or fails the Cancellation_Request, THEN THE Settings_Service SHALL leave the local Subscription unchanged and display a message that billing was not changed.
7. IF the Subscription belongs to another account, THEN THE Settings_Service SHALL reject the Cancellation_Request with a not-authorized result and make no Stripe call.
8. IF the Subscription is already canceled or already has a scheduled cancellation, THEN THE Settings_Service SHALL make no Stripe call and return the current status.
9. WHEN a Cancellation_Request is submitted twice for the same Subscription, THE Settings_Service SHALL leave exactly one scheduled cancellation in Stripe.
10. WHERE the Subscription is a prepaid unassigned seat, THE Settings_Service SHALL cancel it through the same flow.
11. WHERE the Subscription is a Partner per-member subscription, THE Settings_Service SHALL cancel it through the same flow and SHALL keep the billed quantity unchanged until Period_End.
12. WHEN a Cancellation_Request succeeds, THE Settings_Service SHALL create an Audit_Event with the action type `subscription_cancel_scheduled` and the local Subscription id.
13. WHEN a Cancellation_Request succeeds, THE Settings_Service SHALL send a confirmation email stating the Period_End date to the Account_Holder's email address.
14. THE existing per-Senior cancel control on the Caregiver dashboard SHALL use the same Cancellation_Request flow so that both entry points behave identically.

### Requirement 10: Resume a scheduled cancellation

**User Story:** As a Caregiver or Partner, I want to undo a scheduled cancellation before it takes effect, so that protection continues if I change my mind.

#### Acceptance Criteria

1. WHILE a Subscription has a scheduled cancellation and the Period_End has not passed, THE Settings_Page SHALL display a "Keep subscription" action.
2. WHEN the User chooses "Keep subscription", THE Settings_Service SHALL ask Stripe to clear the scheduled cancellation.
3. WHEN Stripe accepts the request, THE Settings_Page SHALL display the Subscription with its next renewal date.
4. IF Stripe rejects or fails the request, THEN THE Settings_Service SHALL leave the Subscription unchanged and display a message that billing was not changed.
5. IF the Subscription is already canceled, THEN THE Settings_Service SHALL reject the request and THE Settings_Page SHALL direct the User to the dashboard flow for adding protection.

### Requirement 11: Payment method and invoices through Stripe

**User Story:** As an Account_Holder, I want to reach my payment method and invoices, so that I can fix a failed payment before I cancel.

#### Acceptance Criteria

1. WHERE the User owns a Billing_Account, THE Settings_Page SHALL display a "Manage payment method and invoices" action.
2. WHEN the User chooses that action, THE Settings_Service SHALL create a Stripe billing portal session for the User's Stripe customer and redirect the browser to its URL.
3. THE Settings_Service SHALL set the billing portal return URL to the Settings_Page.
4. IF the billing portal session cannot be created, THEN THE Settings_Service SHALL display a message that the billing portal is unavailable and SHALL leave all local data unchanged.
5. THE Settings_Service SHALL create a billing portal session only for the Stripe customer id stored on the signed-in User's own Billing_Account.

### Requirement 12: Privacy rights requests that need a person

**User Story:** As a user, I want a clear in-app path for rights that are not automated, so that I know how to ask for correction, human review or an appeal.

#### Acceptance Criteria

1. THE Settings_Page SHALL display in the Legal and consent section the privacy mailbox from `LEGAL_PRIVACY_EMAIL` and the response time from `LEGAL_REQUEST_RESPONSE_DAYS`.
2. THE Settings_Page SHALL display a mail link for each of: request correction, request human review of an automated result, and appeal a refused request.
3. WHEN the User opens one of those links, THE Settings_Page SHALL prefill the email subject with the request type and the User's account identifier.
4. THE Settings_Page SHALL state that Mabel does not sell or share personal data for advertising.

### Requirement 13: Security, audit and error handling

**User Story:** As the operator, I want settings actions protected and logged, so that account takeover or error cannot cause silent data loss.

#### Acceptance Criteria

1. THE Settings_Service SHALL implement each mutation as a Server Action that re-checks the session and role on the server before any read or write.
2. IF a Server Action fails for an unexpected reason, THEN THE Settings_Service SHALL return the generic user-safe message and SHALL NOT expose exception details, SQL, Stripe error bodies or secrets.
3. THE Settings_Service SHALL redact phone numbers and secrets in log output using the existing log-redaction helper.
4. THE Settings_Service SHALL create an Audit_Event for each of: acceptance recorded, consent withdrawn, data exported, subscription cancellation scheduled, subscription cancellation cleared, and account deleted.
5. WHILE a mutation is pending, THE Settings_Page SHALL disable the triggering control and show a progress label.
6. IF a mutation returns a failure, THEN THE Settings_Page SHALL display the failure message next to the control that triggered it and leave the rest of the page usable.
7. THE Settings_Service SHALL reject a mutation whose request origin does not match the application origin.
8. THE Settings_Page SHALL send `Cache-Control: no-store` so that account data is not cached by shared caches.

### Requirement 14: Documentation alignment

**User Story:** As the operator, I want the Privacy Policy and Terms to match what the Settings_Page does, so that the product keeps its published promises.

#### Acceptance Criteria

1. WHEN this feature ships, THE Privacy Policy SHALL describe the Settings_Page as the way to download data, withdraw consent and delete an account, and SHALL state the Acceptance_Record as data collected.
2. WHEN this feature ships, THE Terms of Service SHALL state that cancellation takes effect at Period_End and describe the refund position.
3. WHEN the Privacy Policy or Terms text changes, THE maintainers SHALL update `LEGAL_LAST_UPDATED` in the same change.
4. THE Privacy Policy retention section SHALL state which billing records are kept after Account_Deletion and for how long.
