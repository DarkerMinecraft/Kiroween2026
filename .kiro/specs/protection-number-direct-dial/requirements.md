# Requirements Document

## Introduction

Today the Caregiver is told to turn on call forwarding on the Senior's phone so that calls reach the Protection_Number. This feature reverses that model. The Protection_Number becomes the Senior's public number: the Senior, the Caregiver and the Senior's friends put it on forms, cards and contact lists, and callers dial it directly. The Operator_System screens each call and bridges legitimate calls to the Senior's Personal_Number, which stays private.

The call handling itself already exists and is not redefined here. `live-call-protection` defines caller classification (Saved_Contact, Blocked_Number, Unknown_Caller), the Screener, the Conference, the Senior_Leg dial, the Listener, whispers, family dial-in and call outcomes. `senior-phone-number-provisioning` defines how a Protection_Number is purchased and shown. `senior-call-shield` defines consent, the Forwarding_Gate and the dashboards. This spec changes only what depends on who dials the Protection_Number and how the Personal_Number is reached:

- the call path when a Saved_Contact dials directly and the Senior does not answer,
- caller ID on the leg to the Personal_Number,
- loop protection when the Personal_Number is still forwarding to the Protection_Number,
- missing or invalid Personal_Number,
- dashboard and spoken wording that still describes forwarding,
- compatibility with callers whose phone already forwards to the Protection_Number.

An inbound webhook for a forwarded call and for a direct call has the same shape (`call.to` is the Protection_Number, `call.from` is the original caller), so one inbound path serves both. SignalWire behavior follows the `signalwire-call-flow` steering file. A call-flow requirement counts as done only after a real test call, so each telephony criterion below needs an entry in the Live_Test_Checklist.

Out of scope: number porting (moving the Senior's existing number to SignalWire), voicemail beyond the Screener's existing message taking, SMS, and changes to the Listener, whispers or family dial-in.

## Glossary

- **Operator_System**: The application backend, including its telephony route handlers, SWML builders and SignalWire client.
- **SignalWire**: The telephony provider that delivers calls and webhooks to the Operator_System.
- **Senior**: The person whose calls are screened.
- **Caregiver**: A user with an active CareLink to the Senior.
- **Caller**: The party who dials the Protection_Number.
- **Protection_Number**: The SignalWire number assigned to a Senior. It is the Senior's public number.
- **Personal_Number**: The Senior's real phone number in E.164 form, stored on the ProtectionNumber record. It is private.
- **Direct_Dial_Call**: A call that a Caller places to the Protection_Number.
- **Forwarded_Call**: A call that reaches the Protection_Number because a phone's carrier forwards it there. It arrives at the Operator_System with the same fields as a Direct_Dial_Call.
- **Bridge**: The connection of a Caller to the Personal_Number, either by SWML `connect` (Saved_Contact) or through the Conference and Senior_Leg (Unknown_Caller).
- **Saved_Contact**, **Blocked_Number**, **Unknown_Caller**, **Screener**, **Conference**, **Senior_Leg**, **Call_Outcome**, **Forwarding_Gate**, **Webhook_Token**, **Live_Test_Checklist**: As defined in `live-call-protection`.
- **Dashboard**: The Caregiver dashboard at `/caregiver`.
- **Senior_Dashboard**: The Senior dashboard at `/senior`.
- **Share_Guidance**: The Dashboard text that tells the Caregiver to give the Protection_Number to people and put it on forms and accounts.
- **Loop_Call**: A call whose Caller number equals the Personal_Number of the Senior being called.
- **Unreachable_Result**: The outcome of a Bridge attempt that the Personal_Number does not answer: busy, declined, no answer within 30 seconds, or a failed dial.
- **Masked_Number**: A phone number displayed as its last 4 digits only.

## Requirements

### Requirement 1: Direct dial reaches the Senior after screening

**User Story:** As a Senior, I want people to call my Protection_Number directly and still reach my phone, so that I can give out one public number and keep my real number private.

#### Acceptance Criteria

1. WHEN a Direct_Dial_Call arrives at a Protection_Number and the Forwarding_Gate is active, THE Operator_System SHALL classify the Caller and route the call by the rules of `live-call-protection` Requirement 1, with no difference from a Forwarded_Call.
2. WHEN a Direct_Dial_Call from an Unknown_Caller is approved by the Screener, THE Operator_System SHALL Bridge the Caller to the Personal_Number through the Conference and Senior_Leg of `live-call-protection` Requirements 4 and 5.
3. WHEN a Direct_Dial_Call from a Saved_Contact arrives, THE Operator_System SHALL Bridge the Caller to the Personal_Number with SWML `connect` and no `ai` or `ai_sidecar` verb.
4. WHEN a Direct_Dial_Call from a Blocked_Number arrives, THE Operator_System SHALL end the call without dialing the Personal_Number.
5. THE Operator_System SHALL resolve the Senior only from the dialed Protection_Number and SHALL NOT disclose the Personal_Number to the Caller in SWML sent to the Caller's leg, in spoken text, or in any response the Caller can hear.
6. WHEN the Forwarding_Gate is inactive for the Senior, THE Operator_System SHALL answer a Direct_Dial_Call, play the existing notice and hang up, and SHALL NOT dial the Personal_Number.

### Requirement 2: Caller ID on the leg to the Senior

**User Story:** As a Senior, I want to see who is calling when my phone rings, so that I can decide whether to pick up.

#### Acceptance Criteria

1. WHEN the Operator_System dials the Personal_Number for a Saved_Contact, THE Operator_System SHALL set the caller ID of that leg to the Caller's number if SignalWire accepts it for that leg, and otherwise to the Protection_Number.
2. WHEN the Operator_System dials the Senior_Leg for an Unknown_Caller, THE Operator_System SHALL set the caller ID of that leg to the Protection_Number, because the Senior hears the announcement "Operator here. Connecting a screened call." before the Conference.
3. THE Operator_System SHALL NOT present the Personal_Number as the caller ID on any leg other than the leg that is dialed to the Personal_Number.
4. THE Operator_System SHALL record the original Caller's number, not the caller ID presented to the Senior, on the CallRecord.
5. THE Live_Test_Checklist SHALL include a real call that records the caller ID shown on the Senior's phone for a Saved_Contact and for an Unknown_Caller, and the design SHALL use the recorded result to fix the choice in criterion 1.

### Requirement 3: Unreachable, busy and no-answer fallback

**User Story:** As a Caller, I want to hear what happened when the Senior cannot take my call, so that I am not left on silence or hold.

#### Acceptance Criteria

1. WHEN the Operator_System Bridges a Saved_Contact, THE Operator_System SHALL limit the attempt to 30 seconds using a `connect` parameter listed in the SWML reference.
2. IF a Saved_Contact Bridge ends in an Unreachable_Result, THEN THE Operator_System SHALL play "The person you are calling is not available right now. Please try again later." to the Caller, hang up, and store the Call_Outcome as `senior_no_answer`.
3. IF an Unknown_Caller Bridge ends in an Unreachable_Result, THEN THE Operator_System SHALL end the Caller's call and store the Call_Outcome as `senior_no_answer`, as defined in `live-call-protection` Requirement 5 criteria 4 and 8.
4. WHEN a Bridge ends in an Unreachable_Result, THE Operator_System SHALL NOT disclose to the Caller whether the Senior is home, only that the person is not available.
5. WHEN a Bridge ends in an Unreachable_Result and the Caller was an Unknown_Caller who left a message with the Screener, THE Operator_System SHALL keep that message on the CallRecord.
6. WHEN a Bridge ends in an Unreachable_Result, THE Dashboard SHALL show the call in call history with the outcome label used for `senior_no_answer`.

### Requirement 4: Missing or invalid Personal_Number

**User Story:** As a Caregiver, I want to know when calls cannot reach the Senior because the real number is missing, so that I can fix it before a call is lost.

#### Acceptance Criteria

1. IF a call arrives at a Protection_Number whose stored Personal_Number is empty or is not a valid E.164 number, THEN THE Operator_System SHALL play the not-available notice of Requirement 3 criterion 2 to the Caller, hang up, and SHALL NOT start the Screener or dial any number.
2. IF a call arrives under criterion 1, THEN THE Operator_System SHALL store a CallRecord with the Caller number, the start time and the Call_Outcome `senior_no_answer`.
3. WHILE a Senior's Protection_Number is `active` and the stored Personal_Number is empty or invalid, THE Dashboard SHALL show a page-level warning stating that calls to the Protection_Number cannot reach the Senior until a personal number is saved.
4. WHEN a Caregiver clears or replaces the Personal_Number of a Senior whose Protection_Number is `active`, THE Operator_System SHALL apply the new value to the next inbound call without reprovisioning the Protection_Number.
5. IF a Caregiver submits a Personal_Number equal to the Senior's own Protection_Number, THEN THE Operator_System SHALL reject the submission with a validation error and keep the stored Personal_Number unchanged.

### Requirement 5: Loop protection

**User Story:** As a Senior, I want calls that bounce between my phone and Mabel to stop, so that no call loops and no extra charges build up.

#### Acceptance Criteria

1. IF a call arrives at a Protection_Number and the Caller's normalized number equals the Personal_Number stored for that Protection_Number, THEN THE Operator_System SHALL treat the call as a Loop_Call, play "This number cannot be called from the phone it connects to." to the Caller, hang up, and SHALL NOT dial the Personal_Number.
2. WHEN a Loop_Call is handled, THE Operator_System SHALL store a CallRecord with the Call_Outcome `blocked` and the Caller number.
3. THE Operator_System SHALL apply the Loop_Call check before the Saved_Contact check, so that a Personal_Number saved as a contact cannot start a loop.
4. WHERE the Personal_Number still has carrier call forwarding to the Protection_Number, THE Dashboard SHALL tell the Caregiver in the Share_Guidance to turn that forwarding off, because a bridged call would otherwise be forwarded back to the Protection_Number.
5. IF the Caller's number cannot be normalized to E.164, THEN THE Operator_System SHALL skip the Loop_Call check and classify the Caller under `live-call-protection` Requirement 1 criterion 8.

### Requirement 6: Dashboard wording and Share_Guidance

**User Story:** As a Caregiver, I want the Dashboard to tell me to share the number, so that I do not set up forwarding that the new model does not need.

#### Acceptance Criteria

1. WHILE the Provisioning_State is `active`, THE Dashboard SHALL replace the forwarding instruction in `ProtectionNumberControls` with Share_Guidance that tells the Caregiver to give this number to family, friends and businesses and to use it on forms and accounts instead of the Senior's personal number.
2. WHILE the Provisioning_State is `active`, THE Dashboard SHALL keep the Masked_Number display, the "Show full number" control and the "Copy" control of `senior-phone-number-provisioning` Requirement 4.
3. WHILE the Provisioning_State is `active`, THE Dashboard SHALL label the number "Public number" and SHALL state that calls are screened and then connected to the Senior's personal number.
4. THE Dashboard SHALL replace the "Call forwarding" label and the "Call forwarding is not active yet" heading with wording that describes screening (for example "Call screening"), using the same Active and Not active values.
5. THE Senior_Dashboard SHALL replace the "Call forwarding" label with wording that describes screening and SHALL show the full Protection_Number labelled as the number to give to others, using the existing high-contrast and text-size styles.
6. THE Operator_System SHALL replace the spoken text of `TEST_CALL_MESSAGE` so that it says calls to the Senior's public number are screened and connected, and no longer says calls are forwarded.
7. THE Operator_System SHALL replace the forwarding wording in the privacy page and the consent text with wording that describes screening and connecting calls, and SHALL leave the consent record and its withdrawal behavior unchanged.
8. WHEN a Senior withdraws consent, THE Dashboard SHALL state that calls to the public number are no longer connected to the Senior, and THE Operator_System SHALL apply the Forwarding_Gate to the next call as before.
9. THE Dashboard SHALL show Share_Guidance text that meets the existing accessibility baseline (44 px touch targets, contrast tokens, no new status colors).

### Requirement 7: Compatibility with callers that already forward

**User Story:** As a Caregiver who already set up forwarding, I want my setup to keep working while I switch to sharing the number, so that no call is missed during the change.

#### Acceptance Criteria

1. WHEN a Forwarded_Call arrives at a Protection_Number, THE Operator_System SHALL handle the call exactly as a Direct_Dial_Call, using `call.to` for the Senior and `call.from` for the Caller.
2. THE Operator_System SHALL keep the inbound SWML endpoint URL, the `relay_script` handler and the Webhook_Token unchanged, so that existing Protection_Numbers need no reconfiguration and no migration.
3. THE Operator_System SHALL keep every existing ProtectionNumber record, Personal_Number value and Provisioning_State unchanged by this feature.
4. WHILE a Senior's phone still forwards to the Protection_Number and the Caller is not the Personal_Number, THE Operator_System SHALL continue to Bridge screened calls to the Personal_Number.
5. WHERE a Senior's phone forwards all calls to the Protection_Number, THE Dashboard SHALL keep the Share_Guidance warning of Requirement 5 criterion 4 visible, because a Bridge to a phone that forwards unconditionally returns the call to the Protection_Number.
6. IF a Forwarded_Call arrives with a Caller number that is hidden or missing, THEN THE Operator_System SHALL classify the Caller as an Unknown_Caller and store the CallRecord with an empty Caller number and `normalizationFailed` set, as in `live-call-protection` Requirement 1 criterion 8.

### Requirement 8: Authorization and privacy

**User Story:** As a Senior, I want only my linked Caregivers to see my details and the public number to expose nothing private, so that publishing it is safe.

#### Acceptance Criteria

1. THE Operator_System SHALL authorize every request that reads or changes a Senior's Protection_Number or Personal_Number against an active CareLink or the Senior's own session, as in `senior-phone-number-provisioning` Requirement 4 criteria 6 and 7.
2. IF a user without an active CareLink to the Senior requests the Senior's Personal_Number, THEN THE Operator_System SHALL reject the request as unauthorized.
3. THE Dashboard SHALL display the Personal_Number only as a Masked_Number.
4. THE Operator_System SHALL keep the inbound, swaig, sidecar, report, dial-status and conference-status endpoints protected by the Webhook_Token and the SignalWire signature as before, because the Protection_Number is public and any Caller can start a call.
5. THE Operator_System SHALL NOT write the Personal_Number in full, the Webhook_Token or the inbound webhook URL to logs.
6. WHEN a Caller who is not a Saved_Contact reaches the Screener, THE Screener SHALL NOT state or confirm the Personal_Number or the Senior's availability, as in the existing Screener prompt.

### Requirement 9: Abuse and cost limits on a public number

**User Story:** As the service operator, I want a public number not to create unbounded call costs, so that repeated or hostile calls cannot run up charges.

#### Acceptance Criteria

1. THE Operator_System SHALL keep the existing 60 second Screener inactivity bound and the 30 second Senior_Leg dial timeout for every Direct_Dial_Call.
2. WHEN a Blocked_Number calls, THE Operator_System SHALL end the call without starting the Screener, so that blocked numbers incur no AI cost.
3. WHEN a Saved_Contact calls, THE Operator_System SHALL attach no AI, so that saved contacts incur no AI cost.
4. THE Operator_System SHALL store one CallRecord per inbound call so that a Caregiver can find repeated calls and add the number to the blocklist.

### Requirement 10: Verification

**User Story:** As a developer, I want tests for the changed call paths and a real-call checklist, so that regressions and wrong telephony assumptions are caught.

#### Acceptance Criteria

1. THE System SHALL include unit tests for the Loop_Call check, the missing Personal_Number path, and the Saved_Contact Bridge SWML including the 30 second limit and the fallback notice.
2. FOR ALL Caller numbers and Personal_Numbers, a call is a Loop_Call if and only if the normalized Caller number equals the normalized Personal_Number (invariant property).
3. FOR ALL generated Seniors and Callers, the SWML sent to the Caller's leg SHALL NOT contain the Personal_Number except in the `connect` target of the Saved_Contact Bridge (confidentiality property).
4. FOR ALL Caller numbers, the classification of a Forwarded_Call SHALL equal the classification of a Direct_Dial_Call with the same `call.to` and `call.from` (equivalence property).
5. THE System SHALL include a test that fails if the Dashboard or Senior_Dashboard still render the text "turn on call forwarding" or the label "Call forwarding".
6. THE Live_Test_Checklist SHALL include real calls for: a Saved_Contact reaching the Senior; an Unknown_Caller screened and bridged; a Senior who does not answer; a Senior with a busy line; a missing Personal_Number; a call from the Personal_Number; and a Senior phone that still forwards to the Protection_Number. The real calls are the only proof that the telephony behavior works, as stated in the `signalwire-call-flow` steering file.
