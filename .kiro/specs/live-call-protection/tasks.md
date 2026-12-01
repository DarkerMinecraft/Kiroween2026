# Implementation Plan: Live Call Protection

## Overview

Implementation is in TypeScript (Next.js App Router, Prisma, Vitest, fast-check), matching the design. Work proceeds in this order: schema and shared helpers, pure rule modules, SignalWire client and SWML builders, demo trial state and live-test setup, route handlers (with the first live test right after the connect handoff), caregiver actions and dashboard, then end-to-end live tests.

Rules for every task:
- All SignalWire access is mocked in unit, integration and property tests. No automated test makes a network call (Req 20.9).
- A task that changes call behavior is done only after its Live_Test_Checklist sub-task passes on real phone calls (Req 20.11). Live-test sub-tasks use the table format of `docs/day-1-call-spike.md` (`# | Result | Notes`), with real phone steps and pass criteria, and are never optional.
- A task that breaks an existing test updates that test in the same task, so the full suite (`npm test`) stays green after every task and every checkpoint can pass.
- Follow `.kiro/steering/signalwire-call-flow.md` for every SignalWire behavior. Use arrow-function named exports, interfaces over types, and const maps instead of enums.
- Read the relevant guide in `node_modules/next/dist/docs/` before writing route handlers.

## Tasks

- [x] 1. Schema, migrations and shared helpers
  - [x] 1.1 Add Prisma models and migration
    - Add `isFamily` and `isPrimary` to `KnownContact`
    - Add `BlockedNumber` (unique per senior and e164Number), `CallSession` (including `seniorLegAnswered`, `seniorJoined`, `familyLegIds`, `alertCallPlaced`, `outcome`, `lastWarnAt`, `lastReplyAt`), `FlaggedEvent` and `ProcessedToolCall`
    - Generate the migration and Prisma client
    - _Requirements: 2.5, 5.2, 5.3, 5.11, 8.6, 8.9, 11.5, 12.1, 12.6, 13.10, 14.3_
  - [x] 1.2 Extend constants and add the shared webhook auth helper
    - Add `SUBSCRIPTION_STATES.trial`, `CALL_OUTCOMES`, `LISTENER_TOOLS`, `WHISPER_COOLDOWN_MS` to `src/lib/constants.ts`
    - Create `src/lib/webhook-auth.ts` with `verifyWebhookToken` (timing-safe, extracted from the duplicated copies in inbound and report) and `verifySignalwireSignature` (signing key read from `SIGNALWIRE_SIGNING_KEY`)
    - Add a log redaction helper that never writes the API token
    - _Requirements: 13.5, 13.6, 13.7, 13.8, 14.6, 19.6_

- [x] 2. Pure rule modules
  - [x] 2.1 Implement caller classification
    - Create `src/lib/call-classification.ts` with `classifyCaller`: Blocked wins over Saved, unnormalizable numbers are Unknown with the raw number preserved
    - _Requirements: 1.1, 1.5, 1.8_
  - [x] 2.2 Write property tests for routing
    - **Property 1: Blocked numbers never reach the Personal_Number**
    - **Property 2: Saved_Contact calls carry no AI verb**
    - **Property 3: Caller classification is total and mutually exclusive**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 6.7, 20.1, 20.2**
  - [x] 2.3 Implement the whisper builder and Safety_Filter
    - Create `src/lib/whisper.ts` (`buildWarningWhisper`, `normalizeRiskScore`, `FIXED_ADVICE`, fallback sentence, word limits)
    - Create `src/lib/safety-filter.ts` (`evaluateSafetyFilter`, `buildReplyWhisper`, `SAFE_DEFAULT_REPLY`)
    - _Requirements: 8.1, 8.3, 8.4, 8.7, 9.1, 9.3, 9.4, 9.5, 9.6_
  - [x] 2.4 Write property tests for whisper and Safety_Filter
    - **Property 6: Warning_Whisper shape and the Safety_Filter are total, deterministic functions of their input text**
    - **Validates: Requirements 8.1, 8.3, 8.4, 9.1, 9.3, 9.4, 9.5, 9.6, 20.4, 20.5**
  - [x] 2.5 Implement cooldown claims and the hang-up state machine
    - Create `src/lib/cooldown.ts` with `isWithinCooldown`
    - Create `src/lib/call-session.ts` with `resolveHangupOutcome` (including `seniorLegAnswered` and `endCallerLeg`), plus atomic `updateMany` claims: `claimWarnSeniorCooldown`, `claimReplyCooldown`, `claimAlertCallSlot`, `claimOutcome`, and conditional rollbacks that apply only if the claimed value is still current
    - Release the Alert_Call claim when the dial fails before SignalWire accepts it
    - _Requirements: 5.4, 5.5, 5.5a, 5.6, 5.7, 5.8, 5.9, 5.10, 5.12, 8.9, 8.10, 8.12, 8.13, 9.7, 9.8, 9.10, 9.11, 11.5, 11.5a_
  - [x] 2.6 Write property tests for the hang-up state machine and outcome claim
    - **Property 5: Call_Session hang-up outcome is a pure function of join order and leg state**
    - **Property 11: Exactly one terminal outcome is ever claimed per Call_Session**
    - Include unit tests for the two named scenarios of Req 20.16
    - **Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.12, 20.16, 20.18**
  - [x] 2.7 Write property tests for cooldowns and claims
    - **Property 7: Whisper_Cooldowns are per-session, per-tool, and independent**
    - **Property 12: Cooldown and Alert_Call claims are exactly-once under concurrency**
    - Cover the rollback rule (restore only when no later claim exists) and the unit test of Req 20.17
    - **Validates: Requirements 8.5, 8.9, 8.10, 8.11, 8.12, 8.13, 9.7, 9.8, 9.9, 9.10, 9.11, 11.5, 20.14, 20.15, 20.17, 20.19**
  - [x] 2.8 Implement the Forwarding_Gate trial state (bug fix)
    - Update `isForwardingActive` in `src/lib/screening.ts`: active when consent is valid and state is `active`, or state is `trial` and `TRIAL_FORWARDING` is exactly `"true"`
    - Add `isTrialForwardingEnabled`
    - Update the existing Stripe-only gate test in the same task: in `src/lib/screening-forwarding.property.test.ts`, add `SUBSCRIPTION_STATES.trial` to `subscriptionStateValues`, drive `TRIAL_FORWARDING` (unset, `"true"`, other values) with `vi.stubEnv`, and change the expected value to the new gate. The other tests that call the gate with `active` (`inbound/route.test.ts`, `billing/webhook/route.test.ts`, `billing/webhook/route.property.test.ts`, `family-billing.test.ts`) still pass unchanged; run them to confirm
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.7, 18.8, 18.9, 18.10, 20.10_
  - [x]* 2.9 Write property test for the Forwarding_Gate
    - **Property 9: The forwarding gate is exactly consent-valid AND (active OR trial-with-flag)**
    - Extend `src/lib/screening-forwarding.property.test.ts` with the Property 9 tag and extra `TRIAL_FORWARDING` values (`"TRUE"`, `"1"`, empty string) that must leave trial inactive
    - **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.7, 18.10, 20.7**
  - [x] 2.10 Implement the Listener prompt text
    - Create `src/lib/listener-prompt.ts` with `LISTENER_PROMPT_TEXT` and `AI_SUMMARY_PROMPT_TEXT` following the Req 7 rules (no example sentences, "the caller", trust labels, re-warn when going along, `sidecar_skip` when no action, no leading questions in the summary)
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
  - [x]* 2.11 Write unit tests for the Listener prompt text
    - Assert no gendered pronouns, no example dialogue, and no leading questions in the summary prompt
    - _Requirements: 7.1, 7.3, 7.7_
  - [x] 2.12 Implement the family dial-target resolver
    - Create `src/lib/add-family.ts` with `resolveFamilyDialTargets`: case-insensitive match, one match dials, none or several do not, never dials a number outside the stored Family_Contacts, never re-dials a contact already in the Conference
    - _Requirements: 10.1, 10.5, 10.6, 10.8, 10.9_
  - [x] 2.13 Write property test for `add_family`
    - **Property 4: `add_family` only ever dials the Senior's own Family_Contacts**
    - **Validates: Requirements 10.1, 10.2, 10.5, 10.6, 10.8, 10.9, 20.3**

- [x] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. SignalWire client and SWML builders
  - [x] 4.1 Fix `configureInboundHandler` (bug fix)
    - Send `{ name, call_handler: "relay_script", call_relay_script_url }` with a non-empty `name`, and never `laml_webhooks` or `call_request_url`
    - Update `provisionProtectionNumber` to pass the name and to report a SignalWire rejection without changing provisioning state
    - Update the tests that assert the old body in the same task: `src/lib/signalwire.test.ts` (the `configureInboundHandler` describe block, which asserts `laml_webhooks`, `call_receive_mode`, `call_request_url`, `call_request_method`, and calls it with two arguments in both cases) and `src/app/actions/provisioning.test.ts` (the `[numberId, swmlUrl]` destructure of the mock call, which gains the `name` argument)
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 20.10_
  - [x] 4.2 Add REST wrappers
    - Add `dialCall`, `playWhisper` (`calling.play`, `direction: "listen"`) and `endCall` to `src/lib/signalwire.ts`
    - Read credentials only from env, throw `TelephonyError`, never log the token
    - _Requirements: 5.1, 8.2, 10.2, 11.1, 19.1, 19.6_
  - [x] 4.3 Remove `conversation_timeout` from the Screener SWML (bug fix)
    - In `buildUnknownCallerScreeningSwml`, use `inactivity_timeout` and `attention_timeout` in milliseconds
    - Keep `post_prompt_url` as the summary-storage URL only
    - Update the tests that assert the old param in the same task: `src/lib/swml.test.ts` (the `conversation_timeout: 60` fixture and the `ai.params` assertion) and `src/app/api/telephony/inbound/route.test.ts` (the `ai.params` assertion on the Unknown_Caller SWML)
    - _Requirements: 3.1, 3.5, 3.7, 16.1, 16.2, 16.3, 20.10_
  - [x] 4.4 Add the new SWML builders
    - `buildConnectTransferSwml` returns a SWAIG response whose action list holds an inline SWML document with `transfer: true` that runs `ai_sidecar` then `join_conference` (`start_on_enter: false`, hold audio). It replaces any SWML returned from `post_prompt_url`
    - `buildSidecarInstruction` per Req 6, with no `sidecar_skip` declared and no `live_transcribe`
    - `buildSeniorDialSwml`, `buildFamilyDialSwml`, and `buildAlertCallSwml` (`prompt` with `digit_timeout: 10`, `switch` on `prompt_value`, `transfer` to the Alert_Join_Endpoint on "1")
    - _Requirements: 4.1, 4.2, 5.1, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.8, 10.2, 11.2, 11.3, 11.4_
  - [x]* 4.5 Write property and unit tests for SignalWire shapes
    - **Property 10: Built SWML and callback URLs never use removed/invented fields and always carry required identifiers**
    - Unit tests pin each builder's JSON, including the `buildAlertCallSwml` field names; SignalWire is mocked
    - **Validates: Requirements 4.1, 4.2, 15.1, 15.2, 15.3, 16.1, 16.2, 17.1, 20.8, 20.9**

- [x] 5. Demo trial state and live-test setup
  - [x] 5.1 Add the demo trial script and documentation
    - Create `src/lib/demo-trial.ts` with `setSeniorTrial(seniorId)`: it refuses unless `TRIAL_FORWARDING` is `"true"`, sets the Senior's subscription state to Trial_State (creating a minimal Subscription row if none exists), and recomputes `forwardingActive` through the Forwarding_Gate (reuse `regateForwarding`, or call `isForwardingActive` directly if the helper cannot be imported outside Next)
    - Create `scripts/set-trial.ts` and an `npm run set-trial -- <seniorEmail>` entry that calls it. Add `tsx` as a dev dependency to run scripts, and load `.env` with `dotenv/config`
    - Document `TRIAL_FORWARDING` as demo-only and disabled in production in `README.md`
    - _Requirements: 18.8, 18.9, 18.11, 18.12, 18.13, 18.14_
  - [x]* 5.2 Write unit test for the demo script
    - `setSeniorTrial` refuses to run and leaves state unchanged when `TRIAL_FORWARDING` is not `true`
    - _Requirements: 18.13, 20.22_
  - [x] 5.3 Create `.env.example`
    - List every variable the app needs to take a real call, with a one-line comment each and no real values: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_BETTER_AUTH_URL`, `APP_BASE_URL` (the public ngrok URL), `TELEPHONY_WEBHOOK_SECRET`, `SIGNALWIRE_PROJECT_ID`, `SIGNALWIRE_API_TOKEN`, `SIGNALWIRE_SPACE_URL` (the code reads this name, not `SIGNALWIRE_SPACE`), `SIGNALWIRE_SIGNING_KEY`, `TRIAL_FORWARDING` (demo-only, leave unset in production), `DEFAULT_PHONE_REGION`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_FAMILY_PRICE_CENTS`, `CRON_SECRET`
    - Add the demo seed and live-test phones: `SPIKE_OPERATOR_NUMBER` (the Protection_Number), `SPIKE_SENIOR_PHONE`, `SPIKE_MARIA_PHONE`, `SPIKE_CALLER_PHONE` (the Unknown_Caller), `SPIKE_SAVED_PHONE` (the Saved_Contact), `SPIKE_BLOCKED_PHONE` (the Blocked_Number), and optional `DEMO_CAREGIVER_EMAIL`
    - Confirm `.env` stays gitignored and `.env.example` is not
    - _Requirements: 18.11, 19.6_
  - [x] 5.4 Add the local database and migration commands
    - Create `docker-compose.yml` with a `db` service (`postgres:16`, port 5432, user `postgres`, password `postgres`, database `mabel`, named volume) and add `db:up`, `db:generate` and `db:migrate` npm scripts. Use the Prisma 7 config file explicitly, because the config is named `prisma7.config.ts`, not `prisma.config.ts`
    - Exact commands: `docker compose up -d db`, then `npx prisma generate --config prisma7.config.ts`, then `npx prisma migrate deploy --config prisma7.config.ts`
    - Set `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/mabel` in `.env.example` as the local value. A local Postgres without Docker works the same way: create the `mabel` database and point `DATABASE_URL` at it
    - _Requirements: 20.11_
  - [x] 5.5 Add the demo seed script
    - Extract the inbound URL builder (`APP_BASE_URL` plus `/api/telephony/inbound?token=<TELEPHONY_WEBHOOK_SECRET>`) from `src/app/actions/provisioning.ts` into `src/lib/telephony-urls.ts` and import it from both places
    - Add a `findNumberIdByE164` REST wrapper to `src/lib/signalwire.ts` to look up the purchased number's SignalWire id
    - Create `scripts/seed-demo.ts` and an `npm run seed:demo` entry. It reads the phones from env and fails with a clear message if one is missing, and refuses unless `TRIAL_FORWARDING` is `"true"`. It upserts: a demo Senior with Personal_Number `SPIKE_SENIOR_PHONE` and a valid ConsentRecord; a Saved_Contact (`SPIKE_SAVED_PHONE`); a Blocked_Number (`SPIKE_BLOCKED_PHONE`); a Family_Contact named Maria (`SPIKE_MARIA_PHONE`) with `isFamily` and `isPrimary`; the ProtectionNumber row for `SPIKE_OPERATOR_NUMBER`; and, when `DEMO_CAREGIVER_EMAIL` matches an existing user, an active CareLink to the Senior
    - Put the Senior in Trial_State with `setSeniorTrial` (task 5.1), then call `configureInboundHandler(numberId, name, swmlUrl)` (the signature set in task 4.1) so the Protection_Number points at the public URL
    - Idempotent: every write is an upsert on a unique key, so a re-run creates no duplicates and re-points the number after the ngrok URL changes. Logs show only masked numbers (last 4 digits) and never print the API token, webhook secret or full URL token
    - _Requirements: 2.1, 12.1, 12.3, 15.1, 15.2, 18.8, 18.12, 18.14, 19.6_
  - [x] 5.6 Write unit tests for the demo seed
    - Mock `@/lib/prisma` and `@/lib/signalwire`; assert the records created, `configureInboundHandler` called as `(numberId, name, swmlUrl)` with the number id, a non-empty name and the inbound URL, refusal without `TRIAL_FORWARDING=true`, a clear error for a missing phone variable, a second run creating no duplicates, and no secret in the logged output
    - _Requirements: 15.1, 18.13, 19.6, 20.9_
  - [x] 5.7 Document live testing in `docs/live-testing.md`
    - Steps in order: copy `.env.example` to `.env` and fill it in; `docker compose up -d db`; generate the client and run the migrations (task 5.4 commands); `npm run dev` (port 3000); `ngrok http 3000`; set `APP_BASE_URL` and `BETTER_AUTH_URL` to the ngrok URL and restart the app; `npm run seed:demo`; call the Protection_Number
    - Note that the ngrok URL changes on restart, so rerun the seed after each restart. Explain which phone plays which role, and how to link a Caregiver (sign up in the app, set `DEMO_CAREGIVER_EMAIL`, rerun the seed)
    - Link to `docs/day-1-call-spike.md` for the results table format
    - _Requirements: 18.11, 20.12, 20.13_

- [ ] 6. Telephony route handlers
  - [x] 6.1 Update the inbound route
    - Classify with `classifyCaller` (Blocked before Saved), store a CallRecord, keep the Saved and inactive-gate SWML unchanged
    - Add `senior=<id>` to the Screener `post_prompt_url` (bug fix), verify `X-Signalwire-Signature` when present, return 401 on a bad token or signature, 400 on a bad body, and answer-notice-hangup SWML on a database failure
    - Update `src/app/api/telephony/inbound/route.test.ts` in the same task: extend the Prisma mock with the Blocked_Number lookup, assert `senior` in the `post_prompt_url` query (next to the existing `token` and `call` assertions), and add the Blocked-before-Saved case
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 13.5, 13.6, 13.7, 13.8, 13.9, 17.1, 18.5, 19.2, 20.10_
  - [x] 6.2 Add the SWAIG route with `connect_call`
    - Create `src/app/api/telephony/swaig/route.ts` and resolve the Call_Session only from top-level `call_id` (with `channel_data.call_id` as fallback)
    - On `connect_call`, create the Call_Session, return `buildConnectTransferSwml`, and dial the Senior_Leg by REST with a 30 second timeout (store the returned id). If the gate is inactive, end the call and create no Conference. If the dial fails, end the Caller's call
    - Ignore any AI-supplied Senior id. Reply to any other function name with an empty SWAIG response until the Listener tools exist (task 6.4)
    - Conference status callbacks: every `join_conference` used by the Caller leg (`buildConnectTransferSwml`), the Senior leg (`buildSeniorDialSwml`) and the family legs (`buildFamilyDialSwml`; the alert-join leg in task 6.7 too) must set `status_callback` (a Webhook_Token-protected URL to `/api/telephony/conference-status`) and `status_callback_event` set to the space-separated string `"join leave end"` (SWML `join_conference` reference: `status_callback_event` is a space-separated string of `start end join leave mute hold modify speaker announcement`, and only `end` is sent when it is unset). Without them the conference-status route never receives events and Requirements 5.5, 5.6 and 5.9 cannot work. Update the builders in `src/lib/swml.ts` (task 4.4 code) and their tests, including a test that every `join_conference` in every builder output has both fields. Add a conference-status URL builder to `src/lib/telephony-urls.ts` (created in task 5.5) and use it in the builders
    - Pin the sidecar model: set `ai_sidecar.model` to `"gpt-4.1-mini"` (the model used live; SWML `ai_sidecar` reference field `model`, default `gpt-4o-mini`) in `buildSidecarInstruction`, and update its tests
    - Always pass the Webhook_Token-protected sidecar callback `url` (to `/api/telephony/sidecar`) so the end-of-call summary arrives: make `callbackUrl` required (not optional) in `SidecarInput`, have the route always supply it, and update the tests
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 5.1, 5.2, 5.5, 5.6, 5.8, 5.9, 6.1, 6.2, 13.1, 13.2, 14.2_
  - [x] 6.2a Implement the Screener behavior (Requirement 3)
    - Set `ai.params.static_greeting` in `buildUnknownCallerScreeningSwml` to the Screener_Greeting exactly: "This line is protected by the Operator. Who's calling, and what's it about?"
    - Replace `SCREENING_PROMPT_TEXT` with a prompt following Requirements 3.2 to 3.4: ask for the caller's name and purpose and use only what the caller says; if legitimate, call `connect_call`; if they only want to leave a message, take a short message, read it back once, then call `end_call`; if spam or fraud (asks for money, gift cards, codes or personal details; claims to be from a government agency, a bank or tech support; or won't give a name), politely end the call with `end_call` and never call `connect_call`; never say whether the person being called is home; keep each turn to one or two short sentences
    - Declare two SWAIG functions on the Screener: `connect_call` (`web_hook_url` = `swaigWebhookUrl` carrying both `token` and `senior`; parameters `caller_name` and `purpose`, strings, required; the route keeps ignoring the argument contents) and `end_call` (no webhook; a `data_map` whose output returns response "Goodbye." and action `[{"hangup": true}]`)
    - `buildUnknownCallerScreeningSwml` takes the Senior id (or the webhook URL) so the inbound route can pass it; update the inbound route and its test (`src/app/api/telephony/inbound/route.test.ts`) accordingly
    - Update the swml test that pins the screener `ai` block. Add tests that the screener declares `connect_call` with `token` and `senior` in its URL, declares `end_call` with a hangup action, and has the exact greeting
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 4.1, 17.1_
  - [ ] 6.3 Live_Test_Checklist: screener-to-conference handoff
    - **This handoff has never run on a real call (T8 in `docs/day-1-call-spike.md` is "Not yet tested"). It must pass before the Listener tool tasks (6.4 to 6.7) are built on top of it, so those tasks depend on this one.** Not optional
    - Setup: tasks 5.3 to 5.7 and task 6.2a done, app and ngrok running, seed run. Add the rows to `docs/live-call-protection-checklist.md` in the `docs/day-1-call-spike.md` table format (`# | Result | Notes`) and record each result
    - Row 1: `SPIKE_CALLER_PHONE` (an Unknown_Caller) dials the Protection_Number. Pass: the Screener_Greeting is heard
    - Row 2: the Caller gives a name and a legitimate purpose. Pass: the Screener calls `connect_call` and SignalWire accepts the transfer SWML (the call is not dropped and the logs show no SWML error)
    - Row 3: the Caller waits in the Conference. Pass: hold audio plays and `SPIKE_SENIOR_PHONE` rings within about 5 seconds
    - Row 4: the Senior answers. Pass: the Senior joins the Conference and both people hear each other clearly
    - Row 5: the Listener attached by the transfer SWML does not disturb the call. Pass: both people talk for 30 seconds with no dropped audio and no error from the SWAIG route (Listener tool calls get the empty reply until task 6.4)
    - Row 6: a Saved_Contact and a Blocked_Number call the same Protection_Number once each as a sanity check of the seed data. Pass: the Saved_Contact reaches the Senior's phone directly, and the Blocked_Number never rings it
    - If a row fails, fix and re-run before starting task 6.4. Record what changes in the SWML
    - _Requirements: 3.2, 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 20.11, 20.12, 20.13_
  - [x] 6.4 Add the Listener tool handlers to the SWAIG route
    - `warn_senior`: dedupe via `ProcessedToolCall`, claim the cooldown atomically, whisper only to the stored Senior_Leg, roll back on whisper failure, skip when the Senior_Leg id is missing, store a FlaggedEvent with `after()`, and place the Alert_Call once per session (skip it when there is no Primary_Family_Contact)
    - `reply_to_senior`: Safety_Filter, Safe_Default and the 4 second cooldown claim
    - `add_family`: Family_Contact lookup, dial and whispers ("Calling <name> now.", "I don't have a number for them.", ask which one, did not answer)
    - Reply within 3 seconds and report whisper failures in the SWAIG response
    - _Requirements: 8.1, 8.2, 8.5, 8.6, 8.8, 8.9, 8.12, 8.13, 9.1, 9.2, 9.3, 9.7, 9.8, 9.11, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 11.1, 11.5, 11.5a, 11.6, 11.8, 13.3, 13.10, 19.1, 19.3, 19.4, 19.5_
  - [x] 6.4a Improve whisper quality, filter accuracy and cooldown (live-call fixes)
    - Safety_Filter (`src/lib/safety-filter.ts`): replace the keyword deny-list with intent-based blocking. Block only replies that tell or encourage the Senior to pay, send, share, buy, read out or confirm something, that vouch for the caller ("go ahead and pay", "it's fine to give them your card", "they sound legitimate", "you can trust them"), or that contain digits that look like card, account or code numbers. Mentions inside a warning or negation pass ("don't give your bank details", "never pay by gift card", "real offices don't ask for card numbers on the phone"). Keep every previously blocked dangerous case blocked. Tests: a fixture list of dangerous replies that are all blocked, and a fixture list of cautionary replies that all pass, including "The caller is asking for your bank information instead of payment directly. Be cautious about sharing your bank details." and "The caller is not allowing you to pay directly and insists on your bank info, which is suspicious."
    - `warn_senior` params and whisper (`src/lib/whisper.ts`, `src/lib/swml.ts`, swaig route): params become `scheme` (one short sentence, about 15 words max), `why` (one short sentence, about 20 words max), `advice` (enum `hang_up_call_known_number`, `dont_share`, `dont_pay`, `call_back_later`), `risk_score` and `senior_going_along` (boolean). The server maps each advice value to a fixed sentence ("Hang up and call them back at a number you already have."; "Don't give any numbers, codes or account details."; "Don't pay or buy anything on this call."; "Say you'll call back, then hang up."); the model never writes advice. Whisper = "Operator here. " + scheme + " " + why + " " + advice sentence, under about 45 words. `scheme` and `why` each pass through the Safety_Filter and a word cap; a failing part is dropped; if both fail, use the existing fallback sentence. Tests: param declaration and whisper composition tests (each advice value, unknown advice, a dropped part, both dropped, word cap, total length), with example sentences only in tests
    - Listener prompt (`src/lib/listener-prompt.ts`): fill `scheme` and `why` from the transcript only, choose `advice` from the enum, set `senior_going_along`, and for `reply_to_senior` answer the Senior's actual question in one or two short sentences, say why, then give a safe next step. No examples in the prompt. Update the listener prompt tests in place (`src/lib/listener-prompt.test.ts`) for the new fields and the answer-the-question instruction
    - Cooldown (`src/lib/call-session.ts`, swaig route): when `senior_going_along` is true the minimum gap between Warning_Whispers is 4 seconds instead of 10, still claimed atomically (add `warnSeniorGoingAlong` to `WHISPER_COOLDOWN_MS`). Live failure: at 4 seconds after the first warning the Senior said she would send her bank info, `warn_senior` fired with risk 95 and the 10 second cooldown dropped it. Test: a second `warn_senior` 4 seconds after the first plays when going along and is skipped when not, and concurrent claims still produce exactly one whisper
    - Report route (`src/app/api/telephony/report/route.ts`): after creating the CallRecord, run `callSession.updateMany({ where: { inboundCallId: call, callRecordId: null }, data: { callRecordId } })` so the sidecar summary can find its CallRecord (the report arrives after `connect_call`, so the session exists). Test: the `updateMany` call and arguments, and the report still succeeds when no session matches
    - Update the existing tests that pin the old `warn_senior` params, the old whisper text and the keyword filter in the same task, so `npm test` stays green
    - _Requirements: 7.5, 8.1, 8.3, 8.4, 8.9, 8.10, 8.13, 8.14, 8.15, 9.5, 9.6, 14.9, 20.4, 20.5_
  - [x] 6.5 Add the sidecar callback route and summary storage
    - Create `src/app/api/telephony/sidecar/route.ts` to store the Listener's `conversation_summary` on the matching CallReport, and return 200 storing nothing when there is no match
    - Update the report route so it requires a valid Senior id and returns no SWML. Update `src/app/api/telephony/report/route.test.ts` in the same task: its tests assert connect or decline SWML (`doc.sections.main`) for Known/Allowed, Spam/Fraud, timeout and no-Personal_Number cases, so rewrite them to assert HTTP 200, the stored CallReport and disposition, and no SWML body, and add the 400 case for an unknown Senior id
    - _Requirements: 14.1, 14.2, 14.8, 17.2, 17.3, 17.4, 20.10_
  - [x] 6.6 Add the dial-status and conference-status routes
    - `dial-status`: set `seniorLegAnswered`; on a decline, timeout or failure before the join, claim the outcome and end the Caller's call (`senior_no_answer`)
    - `conference-status`: set `seniorJoined`; handle `participant-leave` with `size: 0` and Caller-leg end via the claim and `resolveHangupOutcome` (play "The caller hung up." only when the Senior_Leg answered); end all legs when the Senior leaves
    - Store the outcome, end time and FlaggedEvents on the CallRecord, and ignore duplicate callbacks
    - _Requirements: 5.3, 5.4, 5.5, 5.5a, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 10.7, 13.5, 13.10, 14.3_
  - [x] 6.7 Add the alert-status and alert-join routes
    - `alert-status`: track the Alert_Call leg, and release the claim when the dial fails before SignalWire accepts it
    - `alert-status` must ignore duplicate and out-of-order call states for the same `call_id` (live: with the route returning 404, SignalWire retried ringing/answered/ended repeatedly and out of order). Apply a state only when it ranks above the last stored state (`created` < `ringing` < `answered` < `ended`), and drop anything after `ended`. Test: duplicates and out-of-order sequences change nothing
    - `alert-join`: require the Webhook_Token, join the leg to the Conference for a live session and store a Family_Leg id, otherwise play "The call has ended." and hang up. The press-1 flow is UNVERIFIED
    - The alert-join `join_conference` also sets `status_callback` and `status_callback_event` per task 6.2
    - _Requirements: 11.2, 11.3, 11.3a, 11.3b, 11.4, 11.5a, 11.7, 11.9, 13.5, 13.6_
  - [ ] 6.8 Write property test for session isolation
    - **Property 8: A Listener_Tool request only ever acts on its own Call_Session**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.10, 19.4, 20.6**
  - [ ]* 6.9 Write route integration tests with SignalWire and Prisma mocked
    - Cover inbound, swaig, sidecar, dial-status, conference-status, alert-status and alert-join: 401 and 400 handling, both orderings of the racing Caller-end and Senior-end callbacks, the Alert_Join_Endpoint token, live and ended session cases, and failure rollbacks
    - _Requirements: 5.12, 11.7, 13.5, 13.6, 13.9, 19.1, 20.9, 20.20_
  - [ ] 6.10 Live_Test_Checklist: Saved_Contact and Blocked_Number routing
    - Add to `docs/live-call-protection-checklist.md` in the `docs/day-1-call-spike.md` table format and run these rows with real phones. Record the result and notes for each row
    - Row 1: a Saved_Contact calls the Protection_Number. Pass: the Senior's phone rings directly and no listener or AI is heard
    - Row 2: a Blocked_Number calls. Pass: the Senior's phone never rings and the call ends
    - Row 3: after the phone-number update, SignalWire accepts the SWML (`relay_script`, non-empty name)
    - This task is done only when every row is a real-call pass
    - _Requirements: 1.2, 1.3, 1.4, 15.1, 20.11, 20.12, 20.13_
  - [ ] 6.11 Live_Test_Checklist: whispers and add_family
    - Run with real phones and record each row (the screened connect is covered by task 6.3)
    - Row 1: the Caller reads a scam script. Pass: a Warning_Whisper is heard by the Senior only
    - Row 2: the Senior asks the Operator a question. Pass: `reply_to_senior` is heard by the Senior only
    - Row 3: "Operator, get <listed name>". Pass: that family phone rings and joins
    - Row 4: "Operator, get <unlisted name>". Pass: "I don't have a number for them." and no dial
    - Row 5: the family member does not answer. Pass: the Senior hears that they did not answer
    - _Requirements: 8.2, 9.2, 10.2, 10.5, 10.7, 20.11, 20.12, 20.13_
  - [ ] 6.12 Live_Test_Checklist: hang-up and no-answer ordering
    - Run with real phones and record each row
    - Row 1: the Caller hangs up while the Senior's phone is ringing. Pass: no playback, the Senior's call ends, outcome `caller_hung_up`
    - Row 2: the Caller hangs up after the Senior answered but before joining. Pass: the Senior hears "The caller hung up.", outcome `caller_hung_up`
    - Row 3: the Caller hangs up after the Senior joined. Pass: the Senior hears "The caller hung up.", all legs end, outcome `connected`
    - Row 4: the Senior does not answer. Pass: the Caller's call ends and the outcome is `senior_no_answer`
    - Row 5: the Senior declines. Pass: the Caller's call ends
    - _Requirements: 5.4, 5.5, 5.5a, 5.7, 5.8, 5.9, 5.10, 20.11, 20.12, 20.13_
  - [ ] 6.13 Live_Test_Checklist: Alert_Call press-1 flow (UNVERIFIED - needs real-call test)
    - The `prompt`, `switch` and `transfer` chain has never run on a real call. Do not mark `buildAlertCallSwml`, `alert-join` or this task done until every row passes
    - Row 1: a first Warning_Whisper triggers the Alert_Call to the Primary_Family_Contact, who hears the scripted line. Pass: the line names the Senior and the red flag
    - Row 2: the contact presses 1. Pass: the contact joins the live Conference and all can talk
    - Row 3: the contact presses nothing for 10 seconds. Pass: the Alert_Call ends
    - Row 4: the contact presses a wrong digit. Pass: the Alert_Call ends
    - Row 5: the contact presses 1 after the call has ended. Pass: they hear "The call has ended."
    - _Requirements: 11.1, 11.2, 11.3, 11.3a, 11.3b, 11.4, 11.7, 20.11, 20.12, 20.13_
  - [ ] 6.14 Live_Test_Checklist: cooldowns and simultaneous warnings
    - Run with real phones and record each row
    - Row 1: a second `warn_senior` more than 10 seconds after the first plays
    - Row 2: a `warn_senior` inside 10 seconds is skipped. Pass: no whisper and no second Alert_Call
    - Row 3: two near-simultaneous `warn_senior` calls. Pass: exactly one Warning_Whisper
    - _Requirements: 8.5, 8.9, 8.13, 11.5, 20.11, 20.12, 20.13_
  - [ ] 6.15 Live_Test_Checklist: trial forwarding gate
    - Row 1: with `TRIAL_FORWARDING=true` and a Trial_State Senior, a call rings the Senior. Pass: the call connects without a Stripe subscription
    - Row 2: with `TRIAL_FORWARDING` unset, the same Senior is called. Pass: the inactive notice plays and the Senior's phone never rings
    - _Requirements: 18.2, 18.5, 18.10, 20.11, 20.12, 20.13_

- [x] 7. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Caregiver actions and dashboard
  - [x] 8.1 Add blocked-number Server Actions
    - Create `src/app/actions/blocked-numbers.ts` with add and remove: active CareLink check, E.164 validation, one record per Senior and number, and no change on failure
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 8.2 Add family and primary flag actions
    - Extend `src/app/actions/known-contacts.ts`: set and clear the family flag, set primary (clears all others for that Senior in one transaction, rejected when not a Family_Contact), unmarking clears primary, deleting a contact removes the family and primary roles. Keep `known-contacts.test.ts` passing and extend its Prisma mock where the new calls need it
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7_
  - [x] 8.3 Add the dashboard outcome labels and call details
    - Create `src/lib/dashboard/disposition-labels.ts` with `labelForDisposition` (falls back to the stored value)
    - Update the caregiver dashboard to show summaries, Flagged_Events and labeled outcomes, plus UI to manage blocked numbers and family or primary flags. Keep `src/lib/dashboard/caregiver.test.ts` passing and extend it for the new fields
    - _Requirements: 14.3, 14.6, 12.1, 12.3, 2.1_
  - [x] 8.4 Apply the retention job to the new data
    - Extend `src/app/api/cron/retention/route.ts` to cover summaries and Flagged_Events, and keep storing no audio or full transcript. Keep `src/lib/retention.test.ts` passing
    - _Requirements: 14.4, 14.5, 14.7_
  - [ ]* 8.5 Write unit tests for the actions and labels
    - Care-link scoping, validation before write, at most one primary, `labelForDisposition` for every outcome with fallback for unknown values
    - _Requirements: 2.3, 2.4, 12.4, 12.5, 12.6, 20.21_
  - [-] 8.6 Live_Test_Checklist: dashboard
    - Row 1: after a real call with a Warning_Whisper, a Caregiver opens the dashboard. Pass: the summary, the Flagged_Event and a readable outcome label all show
    - Row 2: a Caregiver blocks a number, then that number calls. Pass: it never rings the Senior
    - Row 3: a Caregiver changes the primary contact. Pass: the next Alert_Call goes to the new primary
    - _Requirements: 2.1, 12.3, 14.1, 14.2, 14.3, 14.6, 20.11, 20.12, 20.13_

- [ ] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. End-to-end live verification
  - [ ] 10.1 Run the full Live_Test_Checklist
    - Run every row of `docs/live-call-protection-checklist.md` in one session on real phones: Saved, Blocked, screened connect, Warning_Whisper, `reply_to_senior`, `add_family` (listed, unlisted, no answer), Alert_Call press-1 (press, no press, wrong digit), all hang-up and no-answer cases, cooldowns, simultaneous warnings, trial gate, and dashboard summary and Flagged_Events
    - Record pass or fail and notes per row, and fix and re-run any failure
    - _Requirements: 20.11, 20.12, 20.13_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Live-test sub-tasks, the demo seed test (5.6) and the property tests for the Safety_Filter (2.4), cooldowns and claims (2.7), `add_family` (2.13) and session isolation (6.8) are never optional.
- Existing tests are updated inside the task that breaks them (2.8, 4.1, 4.3, 6.1, 6.5), so the suite is green after every task.
- The screener-to-conference handoff (task 6.3) has never run on a real call. The Listener tool tasks 6.4 to 6.7 start only after it passes.
- The Alert_Call press-1 flow (task 6.13) is unverified until a real call passes.
- Property tests use fast-check, one test per design property, each tagged `// Feature: live-call-protection, Property N`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "2.3", "2.5", "2.8", "2.10", "2.12"] },
    { "id": 3, "tasks": ["2.2", "2.4", "2.6", "2.7", "2.9", "2.11", "2.13"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1", "4.3"] },
    { "id": 6, "tasks": ["4.2", "4.4"] },
    { "id": 7, "tasks": ["4.5", "5.1", "5.3"] },
    { "id": 8, "tasks": ["5.2", "5.4", "6.1"] },
    { "id": 9, "tasks": ["5.5", "6.2"] },
    { "id": 10, "tasks": ["5.6", "5.7"] },
    { "id": 11, "tasks": ["6.3"] },
    { "id": 12, "tasks": ["6.4", "6.5", "6.6", "6.7"] },
    { "id": 13, "tasks": ["6.8", "6.9", "6.10"] },
    { "id": 14, "tasks": ["6.11"] },
    { "id": 15, "tasks": ["6.12"] },
    { "id": 16, "tasks": ["6.13"] },
    { "id": 17, "tasks": ["6.14"] },
    { "id": 18, "tasks": ["6.15"] },
    { "id": 19, "tasks": ["7"] },
    { "id": 20, "tasks": ["8.1", "8.2", "8.4"] },
    { "id": 21, "tasks": ["8.3"] },
    { "id": 22, "tasks": ["8.5"] },
    { "id": 23, "tasks": ["8.6"] },
    { "id": 24, "tasks": ["9"] },
    { "id": 25, "tasks": ["10.1"] }
  ]
}
```
