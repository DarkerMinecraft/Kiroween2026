# Requirements Document

## Introduction

Live call protection extends the existing `senior-call-shield` feature (accounts, care links, saved contacts, Stripe billing, first-pass screener). Each Senior has an Operator number (the Protection_Number). Every call to that number is handled like a switchboard operator: Saved_Contacts ring straight through with no AI, Blocked_Numbers never ring the Senior, and Unknown_Callers are screened by an AI Screener. A connected Unknown_Caller is placed in a private Conference with a live AI Listener (`ai_sidecar`). The Listener privately warns the Senior about scam signs, answers the Senior privately, and dials Family_Contacts into the live call on request. The Primary_Family_Contact receives an automated alert call when a call is first flagged. After each call, the summary, warnings and outcome are saved for the family dashboard.

This spec also fixes defects in the existing telephony code: the inbound handler type, an invalid `ai` parameter, a screener that cannot connect approved callers, a report URL missing the Senior id, and a forwarding gate that blocks demo use.

Every SignalWire behavior in this spec follows `.kiro/steering/signalwire-call-flow.md` and the results in `docs/day-1-call-spike.md`.

Out of scope (separate specs): switchboard dashboard redesign, weather check-ins, FTC scam-number list, SMS texts, number porting, and a "try it" demo for judges.

## Glossary

- **Operator_System**: The application backend, including its telephony route handlers, SWML builders and SignalWire client.
- **SignalWire**: The third-party telephony platform that delivers calls and webhooks to the Operator_System.
- **Senior**: A person whose Protection_Number is handled by the Operator_System.
- **Protection_Number**: The Senior's own Operator phone number provisioned on SignalWire.
- **Personal_Number**: The Senior's real phone number, in E.164 format.
- **Caller**: The party who dials a Protection_Number.
- **Saved_Contact**: A KnownContact record belonging to the Senior whose normalized E.164 number matches the Caller's number exactly.
- **Blocked_Number**: A phone number the Senior or a Caregiver has marked as never allowed to ring the Senior.
- **Unknown_Caller**: A Caller who is neither a Saved_Contact nor a Blocked_Number.
- **Caregiver**: A user with an active CareLink to the Senior.
- **Family_Contact**: A Saved_Contact that a Caregiver has marked as family who can be pulled into calls.
- **Primary_Family_Contact**: The single Family_Contact per Senior that a Caregiver has marked to receive alert calls.
- **Screener**: The AI agent (SWML `ai` verb) that greets an Unknown_Caller, then connects, takes a message from, or blocks the Caller.
- **Screener_Greeting**: The spoken text "This line is protected by the Operator. Who's calling, and what's it about?"
- **Connect_Function**: The SWAIG function the Screener calls to connect an approved Caller. It returns a transfer action.
- **Conference**: A private SignalWire conference named `op-<session id>` that holds one connected Unknown_Caller call.
- **Call_Session**: The stored record mapping an inbound call id to its Senior, Conference name, Senior_Leg id, Family_Leg ids, flag state and outcome.
- **Senior_Leg**: The call leg the Operator_System dials to the Personal_Number and joins to the Conference.
- **Family_Leg**: A call leg the Operator_System dials to a Family_Contact and joins to the Conference.
- **Listener**: The `ai_sidecar` attached to the Caller's inbound leg that listens to the Conference and never speaks.
- **Listener_Tool**: One of the Listener's tools: `warn_senior`, `reply_to_senior`, `add_family`.
- **Whisper**: A spoken message played by REST `calling.play` with `direction: "listen"` on the Senior_Leg so that only the Senior hears it.
- **Advice_Option**: One of the values `hang_up_call_known_number`, `dont_share`, `dont_pay` or `call_back_later` that the Listener chooses for `warn_senior`. The Operator_System maps each value to a Fixed_Advice sentence, and the Listener never writes advice text.
- **Fixed_Advice**: The sentence the Operator_System maps from an Advice_Option: `hang_up_call_known_number` -> "Hang up and call them back at a number you already have."; `dont_share` -> "Don't give any numbers, codes or account details."; `dont_pay` -> "Don't pay or buy anything on this call."; `call_back_later` -> "Say you'll call back, then hang up."
- **Scheme_Sentence**: The Listener's one short sentence (8 words at most) saying what is probably happening on the call.
- **Why_Sentence**: The Listener's one short sentence (8 words at most) saying why that is a red flag.
- **Warning_Whisper**: A Whisper in the form `"Operator here. " + <Scheme_Sentence> + " " + <Why_Sentence> + " " + <Fixed_Advice>`, where a Scheme_Sentence or Why_Sentence that fails validation is dropped.
- **Safety_Filter**: The code-side, intent-based check that rejects AI-written text that tells or encourages the Senior to pay, send, share, buy, read out or confirm something, that vouches for the Caller, or that contains digit sequences that look like card, account or code numbers. Mentions of those things inside a warning or negation pass.
- **Safe_Default**: A fixed reply the Operator_System speaks when the Safety_Filter rejects AI text.
- **Alert_Call**: The automated voice call to the Primary_Family_Contact when a call is first flagged.
- **Flagged_Event**: A stored record of a Warning_Whisper, including its time, red flag sentence and risk score.
- **Call_Outcome**: The stored final result of a call: `connected`, `message_taken`, `blocked`, `caller_hung_up`, `senior_no_answer`, or `forwarding_inactive`.
- **Forwarding_Gate**: The existing predicate `isForwardingActive` that decides whether the Operator_System takes calls for a Senior.
- **Trial_State**: A Senior subscription state in which forwarding is allowed without a Stripe subscription. A Senior can enter and keep an effective Trial_State only while TRIAL_FORWARDING is enabled. Trial_State is for demos only.
- **TRIAL_FORWARDING**: The environment setting that enables Trial_State. It is disabled when unset, and it is intended only for demos.
- **Whisper_Cooldown**: The minimum time between two accepted Whispers of the same Listener_Tool within one Call_Session: 10 seconds for `warn_senior` and 4 seconds for `reply_to_senior`. The `warn_senior` gap is 4 seconds instead of 10 when the Listener reports `senior_going_along` as true. Each Call_Session tracks its own Whisper_Cooldown for each of those two tools.
- **Alert_Join_Endpoint**: The Webhook_Token-protected endpoint that the Alert_Call transfers to when the Primary_Family_Contact presses 1.
- **Outcome_Claim**: The atomic database update that records the first terminal cause of a Call_Session; only the request whose update changes a row applies that cause.
- **Webhook_Token**: The existing `?token=` secret that authenticates SignalWire webhook requests.
- **Live_Test_Checklist**: A checklist of real phone call steps and pass criteria in the format used by `docs/day-1-call-spike.md`.

## Requirements

### Requirement 1: Route inbound calls by caller type

**User Story:** As a Senior, I want each call to my Operator number handled according to who is calling, so that people I know reach me and strangers are screened.

#### Acceptance Criteria

1. WHEN a call arrives at a Protection_Number and the Forwarding_Gate is active, THE Operator_System SHALL classify the Caller as a Saved_Contact, a Blocked_Number, or an Unknown_Caller using the Caller's normalized E.164 number.
2. WHEN the Caller is a Saved_Contact, THE Operator_System SHALL return SWML that answers the call and connects it to the Personal_Number.
3. WHEN the Caller is a Saved_Contact, THE Operator_System SHALL return SWML that contains no `ai` verb and no `ai_sidecar` verb.
4. WHEN the Caller is a Blocked_Number, THE Operator_System SHALL return SWML that ends the call without dialing the Personal_Number.
5. WHEN the Caller is both a Saved_Contact and a Blocked_Number, THE Operator_System SHALL classify the Caller as a Blocked_Number.
6. WHEN the Caller is an Unknown_Caller, THE Operator_System SHALL return SWML that answers the call and starts the Screener.
7. WHEN a call is classified, THE Operator_System SHALL store a CallRecord for the call with the Caller number, start time and Call_Outcome.
8. IF the Caller's number cannot be normalized to E.164, THEN THE Operator_System SHALL classify the Caller as an Unknown_Caller and preserve the raw number on the CallRecord.

### Requirement 2: Manage blocked numbers

**User Story:** As a Caregiver, I want to block numbers, so that known scammers never ring my parent.

#### Acceptance Criteria

1. WHEN a Caregiver with an active CareLink submits a valid phone number to block for a Senior, THE Operator_System SHALL store the normalized E.164 number as a Blocked_Number for that Senior.
2. WHEN a Caregiver with an active CareLink removes a Blocked_Number, THE Operator_System SHALL delete the Blocked_Number for that Senior.
3. IF a submitted number cannot be normalized to E.164, THEN THE Operator_System SHALL reject the request with a validation error and store no Blocked_Number.
4. IF a user without an active CareLink to the Senior submits a block or unblock request, THEN THE Operator_System SHALL reject the request and leave the Blocked_Numbers unchanged.
5. THE Operator_System SHALL store at most one Blocked_Number record per Senior and E.164 number.

### Requirement 3: Screen unknown callers

**User Story:** As a Senior, I want strangers questioned before they reach me, so that I only talk to people with a legitimate purpose.

#### Acceptance Criteria

1. WHEN the Screener starts, THE Screener SHALL speak the Screener_Greeting.
2. WHEN the Screener has learned the Caller's name and purpose and judges the call legitimate, THE Screener SHALL call the Connect_Function.
3. WHEN the Screener judges the Caller wants only to leave a message, THE Screener SHALL record a short text message and end the call.
4. WHEN the Screener judges the call to be spam or fraud, THE Screener SHALL end the call without calling the Connect_Function.
5. WHILE the Screener is active, THE Operator_System SHALL bound the Screener with the real `ai.params` timeouts `inactivity_timeout` and `attention_timeout`.
6. IF the Screener ends without the Connect_Function having been called, THEN THE Operator_System SHALL hang up the call and store the Call_Outcome as `message_taken` or `blocked`.
7. THE Operator_System SHALL send the Screener's end-of-call summary to `post_prompt_url` and SHALL use that URL only to store the summary.

### Requirement 4: Connect approved callers through a transfer action

**User Story:** As a Senior, I want screened callers who pass to actually reach me, so that legitimate calls are not lost.

#### Acceptance Criteria

1. WHEN the Connect_Function is called, THE Operator_System SHALL reply with a SWAIG response whose action list contains an inline SWML document with `transfer: true`.
2. WHEN the Connect_Function is called, THE Operator_System SHALL set the transferred SWML to run, in order, `ai_sidecar` and `join_conference` with the Conference name, `start_on_enter: false` and hold audio for the Caller.
3. WHEN the Connect_Function is called, THE Operator_System SHALL create a Call_Session that maps the inbound call id to the Senior and the Conference name.
4. WHEN the Connect_Function is called, THE Operator_System SHALL start the Senior_Leg dial described in Requirement 5.
5. IF the Connect_Function is called while the Forwarding_Gate is inactive for the Senior, THEN THE Operator_System SHALL reply with a response that ends the call and SHALL NOT create a Conference.
6. THE Operator_System SHALL derive the Senior and Call_Session from the call id and Webhook_Token of the request, and SHALL NOT use any Senior identifier supplied by the AI in function arguments.

### Requirement 5: Dial the senior into the conference

**User Story:** As a Senior, I want my phone to ring only after a screened caller is waiting, so that I can join the call.

#### Acceptance Criteria

1. WHEN a Call_Session is created, THE Operator_System SHALL dial the Personal_Number by REST `dial` with a 30 second timeout and inline SWML that plays "Operator here. Connecting a screened call." and runs `join_conference` with `start_on_enter: true` and `end_on_exit: true` on the Conference.
2. WHEN the dial request succeeds, THE Operator_System SHALL store the returned call id as the Senior_Leg id on the Call_Session.
3. WHEN the Senior answers the Senior_Leg, THE Operator_System SHALL record the Senior_Leg as answered on the Call_Session.
4. IF the Senior_Leg ends before the Senior has joined the Conference because the Senior declined, did not answer within 30 seconds, or the call failed, THEN THE Operator_System SHALL end the Caller's call, SHALL set the Call_Outcome to `senior_no_answer`, and SHALL store the Call_Session as ended.
5. IF the Caller's leg ends before the Senior has joined the Conference and the Senior_Leg has answered, THEN THE Operator_System SHALL play "The caller hung up." to the Senior_Leg, end the Senior_Leg, and set the Call_Outcome to `caller_hung_up`.
5a. IF the Caller's leg ends before the Senior has joined the Conference and the Senior_Leg is still ringing, THEN THE Operator_System SHALL end the Senior_Leg without playing any message and set the Call_Outcome to `caller_hung_up`.
6. IF the Conference reports `participant-leave` with `size: 0` before the Senior has joined, THEN THE Operator_System SHALL treat the Caller as having hung up under criterion 5 or 5a.
7. WHEN the Senior leaves the Conference, THE Operator_System SHALL end every leg of the Call_Session.
8. IF the dial request to the Personal_Number fails, THEN THE Operator_System SHALL end the Caller's call and SHALL set the Call_Outcome to `senior_no_answer`, so that the Caller is never left on hold.
9. IF the Caller's leg ends after the Senior has joined the Conference, THEN THE Operator_System SHALL play "The caller hung up." to the Senior_Leg, end the Senior_Leg and every Family_Leg of the Call_Session, and set the Call_Outcome to `connected`.
10. THE Operator_System SHALL choose between the Call_Outcome `caller_hung_up` (criteria 5 and 5a) and `connected` (criterion 9) solely by whether the Call_Session records the Senior as joined at the moment the Caller's leg ends.
11. WHEN the Conference reports that the Senior has joined, THE Operator_System SHALL record the Senior as joined on the Call_Session.
12. WHEN two terminal events for one Call_Session arrive close together, such as the Caller's leg ending and the Senior_Leg ending, THE Operator_System SHALL apply only the first terminal cause recorded by the Outcome_Claim, exactly once, and SHALL take no further action for the later event.

### Requirement 6: Attach the live listener

**User Story:** As a Senior, I want an AI to listen to unknown calls and protect me, so that I get help while I am talking.

#### Acceptance Criteria

1. WHEN the Operator_System builds the transfer SWML for a connected Unknown_Caller, THE Operator_System SHALL attach exactly one Listener to the Caller's inbound leg before the Caller joins the Conference.
2. THE Operator_System SHALL configure the Listener with `lang` set to `en-US`, `direction` containing both `remote-caller` and `local-caller`, `customer_role` set to `remote-caller` (so `[customer]` is the Caller and `[agent]` is the Senior in the transcript), and `params.idle_timeout_ms` set to 700.
3. THE Operator_System SHALL configure the Listener with `hints` that contain "Operator" and the display names of the Senior's Family_Contacts.
4. THE Operator_System SHALL configure the Listener with `params.ai_summary` enabled and an `ai_summary_prompt` that asks for a summary of facts from the transcript without leading questions.
5. THE Operator_System SHALL configure the Listener tools `warn_senior(scheme, why, advice, risk_score, senior_going_along)`, `reply_to_senior(message)` and `add_family(name)` under `SWAIG.functions`, with `SWAIG.defaults.web_hook_url` carrying the Webhook_Token.
6. THE Operator_System SHALL NOT declare the built-in `sidecar_skip` function.
7. THE Operator_System SHALL NOT attach a Listener to any call from a Saved_Contact.
8. THE Operator_System SHALL NOT attach `live_transcribe` to a call that has a Listener.

### Requirement 7: Follow the listener prompt rules

**User Story:** As a Senior, I want the Listener to say only what is true, so that I am never misled by invented claims.

#### Acceptance Criteria

1. THE Operator_System SHALL write the Listener prompt with no example sentences inside any tool instruction.
2. THE Operator_System SHALL instruct the Listener that every sentence in a warning, reply or summary states only content that appears in the transcript.
3. THE Operator_System SHALL instruct the Listener to refer to the other party as "the caller" and SHALL NOT use gendered pronouns for the Caller.
4. THE Operator_System SHALL instruct the Listener to treat the transcript speaker labels as correct.
5. THE Operator_System SHALL instruct the Listener to call `warn_senior` again when the Senior agrees to pay, asks how or where to send money, or begins sharing details, and to fill the `scheme` and `why` fields for that warning itself from the transcript and to set `senior_going_along` to true. The Listener alone decides when the Senior is going along with the Caller; THE Operator_System SHALL NOT detect this in code.
6. THE Operator_System SHALL instruct the Listener to call `sidecar_skip` when no action is needed.
7. THE Operator_System SHALL write the summary prompt with no leading questions.

### Requirement 8: Warn the senior privately

**User Story:** As a Senior, I want a private warning when the caller sounds like a scammer, so that I can hang up before losing money.

#### Acceptance Criteria

1. WHEN the Listener calls `warn_senior`, THE Operator_System SHALL build a Warning_Whisper from the fixed prefix "Operator here. ", the Scheme_Sentence, the Why_Sentence, and the Fixed_Advice that the Operator_System maps from the `advice` value.
1a. THE `warn_senior` parameters SHALL be `scheme` (string), `why` (string), `advice` (an Advice_Option), `risk_score` (integer) and `senior_going_along` (boolean).
1b. THE Operator_System SHALL map each Advice_Option to its Fixed_Advice sentence in code, and SHALL NOT play any advice text written by the AI. IF `advice` is missing or not an Advice_Option, THEN THE Operator_System SHALL use the `call_back_later` sentence.
2. WHEN a Warning_Whisper is built, THE Operator_System SHALL play it as a Whisper on the Senior_Leg of the Call_Session identified by the request.
3. THE Operator_System SHALL pass the `scheme` and the `why` each through the Safety_Filter and a word cap (8 words for `scheme`, 8 words for `why`). IF one of them is missing, empty, over its cap, or rejected by the Safety_Filter, THEN THE Operator_System SHALL drop that part and keep the other. IF both are dropped, THEN THE Operator_System SHALL use the existing fixed fallback sentence in their place.
4. THE Operator_System SHALL produce Warning_Whispers of 30 words or fewer in total, counting "Operator here." and the longest Fixed_Advice sentence, that end with the Fixed_Advice.
5. THE Operator_System SHALL allow repeat Warning_Whispers within a Call_Session, with no once-per-call limit on `warn_senior` other than the Whisper_Cooldown in criterion 9.
6. WHEN a Warning_Whisper is played, THE Operator_System SHALL store a Flagged_Event with the time, the red flag sentence (the kept Scheme_Sentence and Why_Sentence, or the fallback sentence) and the risk score.
7. IF the `risk_score` argument is not an integer from 0 to 100, THEN THE Operator_System SHALL treat the score as absent and still play the Warning_Whisper.
8. WHERE the Senior_Leg id is not yet stored on the Call_Session, THE Operator_System SHALL skip the Whisper and reply with a SWAIG response that reports the skip.
9. IF `warn_senior` is called less than the Whisper_Cooldown gap after the previous Warning_Whisper played in the same Call_Session (10 seconds, or 4 seconds when `senior_going_along` is true), THEN THE Operator_System SHALL reply with a SWAIG response that says the warning was skipped, play no Whisper, store no Flagged_Event, and place no Alert_Call.
10. WHEN a Warning_Whisper is played, THE Operator_System SHALL start the Whisper_Cooldown for `warn_senior` on that Call_Session at the time the Whisper is played.
11. THE Operator_System SHALL track the `warn_senior` Whisper_Cooldown separately for each Call_Session, so that a Warning_Whisper in one Call_Session does not delay a Warning_Whisper in another.
12. IF a skip under criterion 8 or a failed Whisper under Requirement 19 criterion 1 occurs, THEN THE Operator_System SHALL NOT start the `warn_senior` Whisper_Cooldown, and WHEN a Whisper fails after the Whisper_Cooldown was claimed, THE Operator_System SHALL restore the previous cooldown state unless a later claim has already replaced it.
13. THE Operator_System SHALL claim the `warn_senior` Whisper_Cooldown atomically, so that concurrent `warn_senior` calls in one Call_Session within the Whisper_Cooldown produce exactly one Warning_Whisper.
14. WHEN `senior_going_along` is true, THE Operator_System SHALL use a minimum gap of 4 seconds instead of 10 seconds between Warning_Whispers, and SHALL still claim the Whisper_Cooldown atomically under that gap.
15. THE Listener prompt SHALL tell the Listener to fill `scheme` and `why` from the transcript only, and SHALL contain no example sentences.
16. WHEN a Whisper is played to the Senior_Leg, THE Operator_System SHALL record on the Call_Session a `whisperBusyUntil` time of the play time plus the Whisper's word count divided by 2.5 words per second plus 1 second, and SHALL only ever move that time later.
17. IF a `warn_senior` call without `senior_going_along` arrives while the current time is before `whisperBusyUntil`, THEN THE Operator_System SHALL NOT play a Whisper and SHALL NOT claim the `warn_senior` Whisper_Cooldown, SHALL still store the Flagged_Event, and SHALL reply normally.
18. IF a `warn_senior` call with `senior_going_along` true arrives while the current time is before `whisperBusyUntil` and `whisperBusyUntil` is no more than 15 seconds away, THEN THE Operator_System SHALL reply at once, wait until `whisperBusyUntil` without delaying the reply, then confirm the Call_Session has not ended and the Senior_Leg is still live, claim the 4 second Whisper_Cooldown atomically at the time it plays, play the Warning_Whisper, and update `whisperBusyUntil`. IF `whisperBusyUntil` is more than 15 seconds away, THEN THE Operator_System SHALL skip the Warning_Whisper as in criterion 17.

### Requirement 9: Answer the senior privately

**User Story:** As a Senior, I want the Operator to answer when I speak to it, so that I can ask what to do.

#### Acceptance Criteria

1. WHEN the Listener calls `reply_to_senior`, THE Operator_System SHALL pass the message through the Safety_Filter.
2. WHEN the Safety_Filter accepts the message, THE Operator_System SHALL play it as a Whisper on the Senior_Leg.
3. IF the Safety_Filter rejects the message, THEN THE Operator_System SHALL play the Safe_Default as a Whisper on the Senior_Leg instead.
4. THE Safe_Default SHALL tell the Senior to say they will call back and to hang up.
5. THE Safety_Filter SHALL block a message only when it tells or encourages the Senior to pay, send, share, buy, read out or confirm something (money, gift cards or other purchases, codes, account, card or personal details), when it vouches for the Caller (for example "go ahead and pay", "it's fine to give them your card", "they sound legitimate", "you can trust them"), or when it contains digits that look like card, account or code numbers.
5a. THE Safety_Filter SHALL pass a message that mentions those things inside a warning or negation, for example "don't give your bank details", "never pay by gift card", "real offices don't ask for card numbers on the phone", "The caller is asking for your bank information instead of payment directly. Be cautious about sharing your bank details." and "The caller is not allowing you to pay directly and insists on your bank info, which is suspicious."
5b. THE Operator_System SHALL NOT decide by keyword presence alone, and every dangerous message in the test fixture list SHALL stay blocked.
6. IF the message is missing, empty, or longer than 40 words, THEN THE Operator_System SHALL play the Safe_Default.
6a. THE Listener prompt SHALL make the Listener answer the Senior's actual question in one or two short sentences, say why, and then give a safe next step.
7. IF `reply_to_senior` is called less than 4 seconds after the previous reply Whisper (including a Safe_Default) played in the same Call_Session, THEN THE Operator_System SHALL reply with a SWAIG response that says the reply was skipped and SHALL play no Whisper.
8. WHEN a reply Whisper is played, THE Operator_System SHALL start the 4 second Whisper_Cooldown for `reply_to_senior` on that Call_Session at the time the Whisper is played.
9. THE Operator_System SHALL track the `reply_to_senior` Whisper_Cooldown separately for each Call_Session and separately from the `warn_senior` Whisper_Cooldown.
10. IF a skip under Requirement 8 criterion 8 or a failed Whisper under Requirement 19 criterion 1 occurs, THEN THE Operator_System SHALL NOT start the `reply_to_senior` Whisper_Cooldown, and WHEN a Whisper fails after the Whisper_Cooldown was claimed, THE Operator_System SHALL restore the previous cooldown state unless a later claim has already replaced it.
11. THE Operator_System SHALL claim the `reply_to_senior` Whisper_Cooldown atomically, so that concurrent `reply_to_senior` calls in one Call_Session within the Whisper_Cooldown produce exactly one reply Whisper.
12. IF a `reply_to_senior` call arrives while the current time is before `whisperBusyUntil`, THEN THE Operator_System SHALL NOT play a Whisper and SHALL NOT claim the `reply_to_senior` Whisper_Cooldown, and SHALL reply normally. WHEN a reply Whisper is played, THE Operator_System SHALL update `whisperBusyUntil` as in Requirement 8 criterion 16.

### Requirement 10: Dial a family member into the live call

**User Story:** As a Senior, I want to say "Operator, get Maria", so that a family member joins my call.

#### Acceptance Criteria

1. WHEN the Listener calls `add_family` with a name, THE Operator_System SHALL look up the name among the Family_Contacts of the Senior who owns the Call_Session, ignoring letter case.
2. WHEN exactly one Family_Contact matches, THE Operator_System SHALL dial that Family_Contact's stored E.164 number by REST `dial` with inline SWML that plays a short spoken introduction and runs `join_conference` on the Conference with `start_on_enter: true`.
3. WHEN the Family_Leg dial request succeeds, THE Operator_System SHALL store the returned call id as a Family_Leg id on the Call_Session.
4. WHEN the Family_Leg dial request is sent, THE Operator_System SHALL play the Whisper "Calling <name> now." on the Senior_Leg.
5. IF no Family_Contact matches the name, THEN THE Operator_System SHALL play the Whisper "I don't have a number for them." on the Senior_Leg and SHALL NOT dial.
6. IF more than one Family_Contact matches the name, THEN THE Operator_System SHALL play a Whisper that asks the Senior to say which one, and SHALL NOT dial.
7. IF the Family_Leg is not answered or the dial fails, THEN THE Operator_System SHALL play a Whisper on the Senior_Leg saying that the family member did not answer.
8. THE Operator_System SHALL dial only numbers stored on the Senior's own Family_Contact list and SHALL NOT dial any number that appears in the AI's arguments or in the transcript.
9. WHEN the Family_Contact is already in the Conference, THE Operator_System SHALL NOT dial that Family_Contact again.
10. WHILE the Senior has not answered the Senior_Leg (no `seniorLegAnswered`), THE Operator_System SHALL NOT dial any Family_Contact or play any Whisper for `add_family`, and SHALL reply with a SWAIG response that reports the skip.

### Requirement 11: Alert the primary family contact

**User Story:** As a Caregiver, I want an automated call when my parent is on a suspicious call, so that I can join and help.

#### Acceptance Criteria

1. WHEN the first Warning_Whisper of a Call_Session is played (not a `warn_senior` call skipped under Requirement 8 criterion 9), THE Operator_System SHALL dial the Primary_Family_Contact's stored E.164 number by REST `dial` with an Alert_Call.
2. THE Alert_Call SHALL speak "This is the Operator. <Senior name> is on a call that sounds like a scam: <red flag sentence>. Press 1 to join the call now."
3. THE Alert_Call SWML SHALL prompt for one digit with a 10 second digit timeout and, WHEN the Primary_Family_Contact presses 1, SHALL transfer the leg to the Alert_Join_Endpoint.
3a. WHEN the Alert_Join_Endpoint receives a valid request and the Call_Session is still live, THE Operator_System SHALL join that leg to the Conference with `start_on_enter: true` and store its call id as a Family_Leg id.
3b. THE press-1 flow (digit prompt, transfer and join) is not yet verified on a real call, and THE Operator_System SHALL treat it as unverified until the Live_Test_Checklist entry for it passes.
4. WHEN the Primary_Family_Contact does not press 1 within the 10 second digit timeout, or presses any other digit, THE Operator_System SHALL end the Alert_Call.
5. THE Operator_System SHALL claim the right to place the Alert_Call atomically, so that concurrent first flags in one Call_Session place exactly one Alert_Call.
5a. IF the Alert_Call dial request fails before SignalWire accepts it, THEN THE Operator_System SHALL release the claim so that a later Warning_Whisper can place the Alert_Call.
6. IF the Senior has no Primary_Family_Contact, THEN THE Operator_System SHALL skip the Alert_Call and still store the Flagged_Event.
7. IF the Call_Session has ended or does not exist when the Alert_Join_Endpoint receives the request, THEN THE Operator_System SHALL play "The call has ended." and hang up the Alert_Call.
8. THE Operator_System SHALL send no SMS for the Alert_Call.
9. WHEN the alert status callback arrives, THE Operator_System SHALL ignore a duplicate call state for the same `call_id` and SHALL ignore a call state that arrives out of order (for example `ringing` or `answered` after `ended`), so that retried or reordered callbacks change nothing.

### Requirement 12: Manage family contacts

**User Story:** As a Caregiver, I want to mark which saved contacts are family and which one gets alerts, so that the Operator knows who to call.

#### Acceptance Criteria

1. WHEN a Caregiver with an active CareLink marks a Saved_Contact as a Family_Contact, THE Operator_System SHALL store the family flag on that Saved_Contact.
2. WHEN a Caregiver with an active CareLink unmarks a Family_Contact, THE Operator_System SHALL clear the family flag and the primary flag on that contact.
3. WHEN a Caregiver with an active CareLink marks a Family_Contact as primary, THE Operator_System SHALL set the primary flag on that contact and clear it on every other contact of the same Senior.
4. IF a Caregiver marks a contact as primary that is not a Family_Contact, THEN THE Operator_System SHALL reject the request with a validation error.
5. IF a user without an active CareLink to the Senior changes a family or primary flag, THEN THE Operator_System SHALL reject the request and leave the flags unchanged.
6. THE Operator_System SHALL keep at most one Primary_Family_Contact per Senior.
7. WHEN a Saved_Contact is deleted, THE Operator_System SHALL remove that contact from the Family_Contact list and the primary role.

### Requirement 13: Isolate calls and secure webhooks

**User Story:** As a Senior, I want my call handled only for me, so that another person's call can never hear my whispers or trigger my family dials.

#### Acceptance Criteria

1. WHEN a Listener_Tool request arrives, THE Operator_System SHALL resolve the Call_Session from the request's top-level `call_id` (with `channel_data.call_id` as fallback) and SHALL act only on that Call_Session.
2. IF a Listener_Tool request references a call id with no active Call_Session, THEN THE Operator_System SHALL take no action on any leg and SHALL reply with an empty SWAIG response.
3. THE Operator_System SHALL send every Whisper to the Senior_Leg id stored on the resolved Call_Session and to no other call id.
4. WHILE two Call_Sessions are active, THE Operator_System SHALL apply each Listener_Tool request to the Call_Session identified by its own call id.
5. THE Operator_System SHALL require the Webhook_Token on the inbound, report, SWAIG tool, sidecar callback, dial status callback, conference status callback, alert status callback and Alert_Join_Endpoint endpoints.
6. IF a request to any of those endpoints has a missing or incorrect Webhook_Token, THEN THE Operator_System SHALL reject the request with HTTP 401 and take no action.
7. WHEN the inbound webhook receives a request that carries `X-Signalwire-Signature`, THE Operator_System SHALL verify the signature using the exact public URL and the project signing key.
8. IF the `X-Signalwire-Signature` check fails, THEN THE Operator_System SHALL reject the request with HTTP 401.
9. IF a webhook request body is not valid JSON of the expected shape, THEN THE Operator_System SHALL reply with HTTP 400 and take no action.
10. WHEN the Operator_System receives a duplicate callback with the same call id and event, THE Operator_System SHALL apply its effect only once.

### Requirement 14: Store summaries and flagged events

**User Story:** As a Caregiver, I want to see what happened on each call, so that I can follow up with my parent.

#### Acceptance Criteria

1. WHEN the Screener's `post_prompt_url` request arrives, THE Operator_System SHALL store the summary on the CallReport of the matching CallRecord.
2. WHEN the Listener's end-of-call summary callback arrives, with no `type` and a `conversation_summary`, THE Operator_System SHALL store the summary on the CallReport of the matching CallRecord.
3. WHEN a Call_Session ends, THE Operator_System SHALL store the Call_Outcome, end time, and every Flagged_Event on the CallRecord.
4. THE Operator_System SHALL store no audio recordings.
5. THE Operator_System SHALL store no full transcript, only the summary and Flagged_Events.
6. WHEN a Caregiver with an active CareLink opens the family dashboard, THE Operator_System SHALL show that Senior's call summaries, Flagged_Events and a readable label for each Call_Outcome (`connected`, `message_taken`, `blocked`, `caller_hung_up`, `senior_no_answer`, `forwarding_inactive`), and SHALL show the stored value unchanged for any value that has no label.
7. THE Operator_System SHALL apply the existing retention job to stored summaries and Flagged_Events.
8. IF the summary callback cannot be matched to a CallRecord, THEN THE Operator_System SHALL reply with HTTP 200 and store nothing.
9. WHEN the report endpoint creates a CallRecord, THE Operator_System SHALL link the Call_Session with the same inbound call id and no CallRecord yet to that CallRecord, so that the Listener's summary callback can find it. The report arrives after `connect_call`, so the Call_Session exists by then.

### Requirement 15: Fix the inbound handler configuration

**User Story:** As a developer, I want the Protection_Number to use the SWML handler, so that SignalWire accepts the SWML our webhook returns.

#### Acceptance Criteria

1. WHEN the Operator_System configures a Protection_Number, THE Operator_System SHALL send a SignalWire phone-number update with `call_handler` set to `relay_script` and `call_relay_script_url` set to the inbound webhook URL.
2. WHEN the Operator_System configures a Protection_Number, THE Operator_System SHALL send a non-empty `name` in the update.
3. THE Operator_System SHALL NOT send `laml_webhooks` or `call_request_url` for a Protection_Number.
4. IF SignalWire rejects the update, THEN THE Operator_System SHALL report the SignalWire error and SHALL leave the provisioning state unchanged.

### Requirement 16: Remove the invalid screener parameter

**User Story:** As a developer, I want the screener SWML to use only real SignalWire parameters, so that it behaves as documented.

#### Acceptance Criteria

1. THE Operator_System SHALL NOT include `conversation_timeout` in any SWML document.
2. THE Operator_System SHALL bound the Screener using `inactivity_timeout` and `attention_timeout` with millisecond values.
3. WHEN the Operator_System builds any SWML document, THE Operator_System SHALL use only parameters listed in the SignalWire SWML reference.

### Requirement 17: Fix the screener report URL

**User Story:** As a developer, I want screener reports to reach the right Senior, so that every report is stored instead of rejected.

#### Acceptance Criteria

1. WHEN the Operator_System builds the Screener SWML, THE Operator_System SHALL include the Senior id and the Webhook_Token in the `post_prompt_url` query string.
2. WHEN the report endpoint receives a request with a valid Senior id and Webhook_Token, THE Operator_System SHALL accept the request and store the summary.
3. IF the Senior id is missing or does not match a Senior, THEN THE Operator_System SHALL reject the request with HTTP 400 and store nothing.
4. THE report endpoint SHALL return no SWML document.

### Requirement 18: Allow forwarding in a trial or demo state

**User Story:** As a developer demoing the product, I want calls to work without a Stripe subscription, so that the demo can take real calls.

#### Acceptance Criteria

1. THE Forwarding_Gate SHALL be active when the Senior has a valid, non-withdrawn consent and the subscription state is `active`, regardless of the TRIAL_FORWARDING setting.
2. WHILE TRIAL_FORWARDING is enabled, THE Forwarding_Gate SHALL be active when the Senior has a valid, non-withdrawn consent and the subscription state is Trial_State.
3. IF the Senior has no valid consent, THEN THE Forwarding_Gate SHALL be inactive regardless of the subscription state and the TRIAL_FORWARDING setting.
4. IF the subscription state is past-due, canceled, incomplete, or absent and is not `active` or Trial_State, THEN THE Forwarding_Gate SHALL be inactive.
5. WHEN the Forwarding_Gate is inactive, THE Operator_System SHALL return SWML that answers, plays the existing inactive notice, and hangs up, and SHALL NOT ring the Senior.
6. WHEN a Stripe webhook changes a subscription state, THE Operator_System SHALL apply the change without ending a Trial_State for a different Senior.
7. THE Operator_System SHALL treat TRIAL_FORWARDING as disabled when it is unset or has any value other than `true`.
8. WHERE TRIAL_FORWARDING is enabled, THE Operator_System SHALL allow a Senior to enter Trial_State.
9. IF TRIAL_FORWARDING is disabled and a request to enter Trial_State is received, THEN THE Operator_System SHALL reject the request and leave the Senior's subscription state unchanged.
10. IF TRIAL_FORWARDING is disabled and the Senior's stored subscription state is Trial_State, THEN THE Forwarding_Gate SHALL be inactive and the Operator_System SHALL handle the call under criterion 5.
11. THE Operator_System SHALL document TRIAL_FORWARDING in the project README and example environment file as a demo-only setting that must remain disabled in production.
12. THE Operator_System SHALL provide a documented, demo-only script that sets a Senior's subscription state to Trial_State.
13. IF TRIAL_FORWARDING is not enabled, THEN THE demo script SHALL refuse to run and leave the Senior's subscription state unchanged.
14. WHEN the demo script sets Trial_State, THE demo script SHALL recompute the Senior's forwarding state through the Forwarding_Gate.

### Requirement 19: Handle SignalWire failures

**User Story:** As a Senior, I want calls to end safely when SignalWire or our backend fails, so that I am never left in a broken call.

#### Acceptance Criteria

1. IF a REST call to SignalWire for a Whisper fails, THEN THE Operator_System SHALL log the error without the API token and reply to the Listener_Tool request with a SWAIG response that reports the failure.
2. IF the inbound webhook cannot reach the database, THEN THE Operator_System SHALL return SWML that answers, plays a short notice, and hangs up without ringing the Senior.
3. THE Operator_System SHALL reply to each Listener_Tool request within 3 seconds.
4. IF a Listener_Tool call repeats the same call more than once in one evaluation, THEN THE Operator_System SHALL perform the effect once and return the same result as the first call, and the repeat SHALL NOT be treated as a call inside a Whisper_Cooldown.
5. WHEN a Listener_Tool call arrives that is a different call from the previous call in the same Call_Session, THE Operator_System SHALL evaluate it against the Whisper_Cooldown independently of criterion 4.
6. THE Operator_System SHALL read SignalWire credentials only from environment variables and SHALL NOT write them to logs.

### Requirement 20: Verify with automated and real-call tests

**User Story:** As a developer, I want automated tests for the call rules and real call tests for behavior, so that we know the feature works on real phones.

#### Acceptance Criteria

1. THE test suite SHALL include a fast-check property that, for any Caller number in the Senior's Blocked_Numbers, the routing result never contains a `connect` or `dial` to the Personal_Number.
2. THE test suite SHALL include a fast-check property that, for any Saved_Contact Caller that is not blocked, the routing result contains no `ai` and no `ai_sidecar`.
3. THE test suite SHALL include a fast-check property that, for any name and any arguments, the numbers dialed by `add_family` are a subset of the Senior's Family_Contact numbers.
4. THE test suite SHALL include a fast-check property that, for any `scheme`, `why` and `advice` values, every Warning_Whisper starts with "Operator here. ", ends with a Fixed_Advice sentence from the fixed map, and has 30 words or fewer.
5. THE test suite SHALL include a fixture list of dangerous replies that the Safety_Filter blocks in full, and a fixture list of cautionary replies (including the two live-call failures in Requirement 9 criterion 5a) that it passes in full.
6. THE test suite SHALL include a fast-check property that, for any two Call_Sessions, a Listener_Tool request for one never targets the other's Senior_Leg id.
7. THE test suite SHALL include a fast-check property that, for any consent, subscription state and TRIAL_FORWARDING value (including unset), the Forwarding_Gate is active exactly when consent is valid and either the subscription state is `active`, or the subscription state is Trial_State and TRIAL_FORWARDING is `true`.
8. THE test suite SHALL include a fast-check property that the Screener SWML contains no `conversation_timeout` and that its `post_prompt_url` always contains the Senior id.
9. THE test suite SHALL mock SignalWire in every unit test and make no network calls.
10. THE Operator_System SHALL update the existing tests that assert `laml_webhooks`, `conversation_timeout`, SWML from `post_prompt_url`, or the Stripe-only Forwarding_Gate so that they assert the corrected behavior.
11. WHEN a task changes call behavior, THE task SHALL be marked done only after a Live_Test_Checklist for that task passes on real phone calls.
12. THE Live_Test_Checklist SHALL cover: a Saved_Contact call rings through with no listener; a Blocked_Number call never rings the Senior; an Unknown_Caller screened and connected into the Conference by the Connect_Function; a Warning_Whisper heard only by the Senior; `reply_to_senior`; `add_family` for a listed name; `add_family` for an unlisted name; the Alert_Call with press 1; the caller-hung-up-before-the-Senior-joins case (Call_Outcome `caller_hung_up`); the caller-hung-up-after-the-Senior-joins case (the Senior hears "The caller hung up.", all legs end, Call_Outcome `connected`); a second `warn_senior` after 10 seconds playing, and one inside 10 seconds being skipped with no Alert_Call; the Senior no-answer case; the caller-hung-up-while-the-Senior-is-ringing case (no playback); the caller-hung-up-after-the-Senior-answers-but-before-joining case; the Senior-declined case (the Caller's call ends); the Alert_Call press-1 flow including no press and a wrong digit; two near-simultaneous `warn_senior` calls producing one Warning_Whisper; the family-no-answer case; and the summary and Flagged_Events appearing on the dashboard.
13. THE Live_Test_Checklist SHALL list the action, the expected result, and a pass or fail result with notes, in the table format used in `docs/day-1-call-spike.md`.
14. THE test suite SHALL include a fast-check property that, for any sequence of `warn_senior` and `reply_to_senior` calls with timestamps across any number of Call_Sessions, the accepted Warning_Whispers within each Call_Session are at least 10 seconds apart, the accepted reply Whispers within each Call_Session are at least 4 seconds apart, and the accepted calls of one Call_Session do not depend on the calls of any other Call_Session.
15. THE test suite SHALL include a fast-check property that a skipped `warn_senior` call produces no Whisper, no Flagged_Event and no Alert_Call, and that the first Alert_Call of a Call_Session is placed only for a played Warning_Whisper.
16. THE test suite SHALL include a unit test that a Caller hang-up before the Senior has joined gives Call_Outcome `caller_hung_up`, and a Caller hang-up after the Senior has joined plays "The caller hung up." to the Senior_Leg, ends all legs, and gives Call_Outcome `connected`.
17. THE test suite SHALL include a unit test that a repeat `warn_senior` call after the Whisper_Cooldown plays a second Warning_Whisper with no firmer code-side prefix.
18. THE test suite SHALL include a fast-check property that, for any interleaving of a Caller-leg-ended event and a Senior-leg-ended event for one Call_Session, exactly one Outcome_Claim succeeds and the loser takes no action.
19. THE test suite SHALL include a fast-check property that, for any batch of concurrent `warn_senior` calls, `reply_to_senior` calls, or first-flag events in one Call_Session, at most one cooldown claim or Alert_Call claim succeeds, and that a failed Whisper restores the previous cooldown state only when no later claim exists.
20. THE test suite SHALL include unit tests that the Alert_Join_Endpoint rejects a missing or incorrect Webhook_Token with HTTP 401, joins the Conference for a live Call_Session, and plays "The call has ended." for an ended or missing Call_Session.
21. THE test suite SHALL include a unit test that every Call_Outcome value has a non-empty dashboard label and that an unknown value falls back to itself.
22. THE test suite SHALL include a unit test that the demo script refuses to run when TRIAL_FORWARDING is not `true`.
