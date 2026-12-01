# Design Document

## Overview

Live call protection extends the existing `senior-call-shield` codebase with a live, in-call AI protection layer. Today, an inbound call to a Senior's Protection_Number is handled by `/api/telephony/inbound` (classify caller, screen with an `ai` agent, connect or decline) and `/api/telephony/report` (the screener's `post_prompt_url` target). This spec adds: a Blocked_Numbers list, family/primary flags on `KnownContact`, a Conference-based connect path with a live `ai_sidecar` Listener that privately warns the Senior and can dial family in, an automated Alert_Call to the Primary_Family_Contact, and a full Call_Session state machine for hang-up ordering. It also fixes four defects in the existing telephony code (Requirements 15-18) found by reading that code directly (see "Findings from the existing code" below).

The design follows `.kiro/steering/signalwire-call-flow.md` exactly: SWML/JSON and REST only (never cXML/LaML), `relay_script` as the inbound handler, no invented SWML parameters, whispers via `calling.play` with `direction: "listen"`, and `customer_role: remote-caller` (experiment; `[customer]` = caller, `[agent]` = senior) with `idle_timeout_ms: 700` for the sidecar, all **VERIFIED LIVE** per `docs/day-1-call-spike.md`.

### Findings from the existing code (affect this design)

Reading `src/lib/signalwire.ts`, both telephony routes, `src/lib/swml.ts`, `src/lib/screening.ts`, `prisma/schema.prisma`, `src/app/actions/known-contacts.ts`, `src/app/actions/care-links.ts`, `src/app/actions/provisioning.ts`, and `src/lib/authz.ts` surfaced the exact defects Requirements 15-17 describe, plus details the requirements don't fully spell out:

1. **`configureInboundHandler` (src/lib/signalwire.ts:256-271) sends the wrong handler.** It PUTs `call_handler: "laml_webhooks"`, `call_receive_mode: "voice"`, `call_request_url`, `call_request_method: "POST"` — the cXML handler shape, with no `name` field. Requirement 15 requires `call_handler: "relay_script"` + `call_relay_script_url` + a non-empty `name`, and no `laml_webhooks`/`call_request_url`. This function must be rewritten, and `src/lib/signalwire.test.ts:161-191` and `src/app/actions/provisioning.test.ts:102-230` (which assert the old body shape) must be updated in place (Req 19.10 pattern, applied here as part of Req 15/20.10).
2. **`buildUnknownCallerScreeningSwml` (src/lib/swml.ts:44, 82) sends `conversation_timeout`.** This field does not exist in the SWML `ai` reference (steering rule 4). Requirement 16 requires `inactivity_timeout`/`attention_timeout` in milliseconds instead. `src/lib/swml.test.ts:44-76` pins the old shape and must be updated.
3. **The report endpoint's senior linkage comes only from the query string/body, never embedded by the inbound builder itself** (`src/app/api/telephony/inbound/route.ts:170-176` builds `postPromptUrl` with only `token` and `call`, no `senior`). `report/route.ts:300-305` already requires `?senior=`, but nothing upstream guarantees it is ever supplied — the Screener's actual `post_prompt_url` lacks a senior id today. Requirement 17 is therefore a real, reachable bug: the inbound handler must add `senior=<id>` to the post-prompt URL it builds, not just the report handler validating a parameter nothing supplies in production.
4. **The forwarding gate (`src/lib/screening.ts:100-103`) is `hasValidConsent && subscriptionState === SUBSCRIPTION_STATES.active`** with no Trial_State concept anywhere in `constants.ts` or the schema. Requirement 18's Trial_State is new, not a fix to existing trial logic — `SUBSCRIPTION_STATES` has no `trial` value and `TRIAL_FORWARDING` does not exist in code, `.env`, or the README today. This design adds both.
5. **`SeniorProfile.forwardingActive` is materialized in four places** (`consent.ts`, `family-billing.ts`, `app/api/billing/webhook/route.ts`, and implicitly checked in `inbound/route.ts` via a fresh `isForwardingActive` call) — all four call the single `isForwardingActive` predicate already, which is the right pattern to extend for Trial_State; no new call sites are needed beyond adding the Trial_State case to the one predicate.
6. **`KnownContact` has no family/primary columns today** — Requirement 10/11/12's Family_Contact and Primary_Family_Contact are wholly new schema, added as columns on the existing `KnownContact` model rather than a new table, since a Family_Contact is defined in the glossary as "a Saved_Contact that a Caregiver has marked as family."
7. **There is no Blocked_Numbers model** — added as a new `BlockedNumber` table mirroring `KnownContact`'s shape (`@@unique([seniorId, e164Number])`).
8. **There is no Call_Session, Flagged_Event, or cooldown-tracking persistence** — all net-new in this design.
9. **The existing inbound/report flow uses `connect` (a two-party bridge), never a conference.** Requirement 4-6 require a `join_conference`-based topology per the steering doc ("Adding family mid-call needs a conference from the start"). This design keeps the existing Saved_Contact/Blocked/`isForwardingActive`-inactive paths exactly as they are (`connect` to personal number, hangup, hangup) and only replaces the Unknown_Caller branch's post-screening connect step with the new Conference + Listener + Senior-dial topology; `buildKnownContactConnectSwml` and `buildForwardingInactiveSwml` are unchanged.
10. **Webhook token checking is duplicated** almost identically in `inbound/route.ts` (`isValidToken`) and `report/route.ts` (`isValidToken`), both using `timingSafeEqual` against `TELEPHONY_WEBHOOK_SECRET`. This design extracts one shared `verifyWebhookToken` helper (Req 13.5) used by every new endpoint instead of a third copy.
11. **`DEFAULT_REGION_FALLBACK`, `CALL_DISPOSITIONS`, and the retry/fallback pattern in `report/route.ts`** (`createCallRecordWithRetry`, 3 attempts then a minimal `recording_failure` row) are reused as-is; no changes needed there.

### Key design decisions

- **Reuse the existing classification and gate exactly; extend, don't replace.** `isForwardingActive`, `normalizeToE164`, `matchesKnownContact`, and the Known/Blocked/Unknown branch in `/api/telephony/inbound` stay the shape they are; this spec adds a Blocked_Number check before the Known_Contact check (Req 1.5: blocked wins over known) and swaps only the Unknown_Caller SWML for the new screener-to-conference flow.
- **One pure state-machine function decides `caller_hung_up` vs `senior_no_answer` vs `connected`.** *(Revised by this update.)* `resolveHangupOutcome(state, event)` takes `{ seniorJoined: boolean, seniorLegAnswered: boolean }` and the event type, so Requirement 5.4-5.10's rules — including whether to whisper before ending the Senior_Leg and whether to end the Caller's own leg — are testable without any SignalWire mocking (Property 5). Which of two racing events (a Caller hang-up and a Senior-leg-ends) gets to call this function at all is decided separately, by an atomic `outcome IS NULL` database claim the route handlers perform before calling it (Property 11) — the pure function itself has no concurrency story, only the caller does.
- **Cooldowns are timestamps on `CallSession`, claimed atomically, checked by one pure predicate per tool.** *(Revised by this update.)* `isWithinCooldown(now, lastPlayedAt, cooldownMs)` remains the pure predicate shared by `warn_senior` and `reply_to_senior` for tests and for reasoning about spacing (Property 7), but the actual accept/reject decision for a live request is an atomic conditional `updateMany` (Property 12), because two webhook deliveries for the same session can arrive close enough together that a non-atomic read-then-write would let both through. *(Live-call fix.)* The `warn_senior` gap is 10 seconds normally and 4 seconds when the Listener reports `senior_going_along: true`; the claim takes the gap as a parameter and stays a single atomic `updateMany`.
- **The Safety_Filter and whisper builders are pure functions over strings.** *(Revised by live-call fixes.)* No AI call is made to filter; a deterministic, intent-based check runs in our code so it is exhaustively testable (Property 6) and never depends on SignalWire being reachable. The filter blocks by what the sentence asks the Senior to do or vouches for, not by which words appear, because a keyword deny-list blocked correct cautionary replies on live calls. The model never writes advice: it picks an enum value and the server maps it to a fixed sentence.
- **Call_Session resolution is always by `call_id`, never by AI-supplied senior/number arguments.** Every Listener_Tool handler and the Connect_Function resolve the session server-side from top-level `call_id` (with `channel_data.call_id` as fallback), so Requirement 10.8/13 (never dial numbers from AI args, never trust an AI-supplied senior id) are structural, not a runtime check that could be forgotten (Property 4, Property 8).
- **SWML builders stay pure; the SignalWire client stays a thin REST wrapper.** Mirrors the existing split (`swml.ts` has zero IO, `signalwire.ts` does all IO) so route handlers remain the only place that touches Prisma or `fetch`.
- **Trial_State is a `subscriptionState` sentinel value, not a new column.** Adding `trial` to `SUBSCRIPTION_STATES` and gating entry into it with `TRIAL_FORWARDING` keeps `isForwardingActive` a single predicate with one more branch, rather than a second independent gate.

## Architecture

### System context (additions in bold-ish; existing boxes kept for orientation)

```mermaid
graph TB
  subgraph Telephony[SignalWire]
    PN[Protection_Number]
    SCREENER[ai Screener]
    SIDECAR[ai_sidecar Listener]
    CONF[Conference op-&lt;session&gt;]
  end
  subgraph NextApp[Next.js 16 App Router]
    INBOUND[/api/telephony/inbound/]
    REPORT[/api/telephony/report/]
    SWAIG[/api/telephony/swaig new/]
    SIDECARCB[/api/telephony/sidecar new/]
    DIALCB[/api/telephony/dial-status new/]
    CONFCB[/api/telephony/conference-status new/]
    ALERTCB[/api/telephony/alert-status new/]
    ALERTJOIN[/api/telephony/alert-join new, UNVERIFIED/]
    SA[Server Actions - blocked numbers, family flags]
  end
  subgraph Data[(Postgres via Prisma)]
    CS[(CallSession)]
    FE[(FlaggedEvent)]
    BN[(BlockedNumber)]
    KC[(KnownContact + family/primary)]
    CR[(CallRecord / CallReport)]
  end

  PN -->|answer, classify| INBOUND
  INBOUND -->|Unknown_Caller| SCREENER
  SCREENER -->|post_prompt_url| REPORT
  SCREENER -->|connect_call SWAIG| SWAIG
  SWAIG -->|transfer SWML: ai_sidecar + join_conference| SIDECAR
  SIDECAR --> CONF
  SWAIG -->|REST dial senior| CONF
  SIDECAR -->|tool webhook| SWAIG
  SIDECAR -->|lifecycle callback| SIDECARCB
  CONF -->|status callback| CONFCB
  INBOUND -. REST dial .-> DIALCB
  SWAIG -->|REST dial family/alert| ALERTCB
  SWAIG -. SWML prompt+switch, press 1 .-> ALERTJOIN
  ALERTJOIN --> CONF
  ALERTJOIN <--> CS
  SWAIG <--> CS
  SWAIG --> FE
  INBOUND <--> BN
  INBOUND <--> KC
  SA <--> BN
  SA <--> KC
```

### Call flow: Unknown_Caller through to a protected conference

```mermaid
sequenceDiagram
  participant Caller
  participant SW as SignalWire
  participant Inbound as /api/telephony/inbound
  participant Screener as ai Screener
  participant Swaig as /api/telephony/swaig
  participant Sidecar as ai_sidecar Listener
  participant Senior
  participant Family

  Caller->>SW: dials Protection_Number
  SW->>Inbound: POST call webhook
  Inbound->>Inbound: classify (Blocked? Saved? else Unknown)
  Inbound-->>SW: SWML: answer, ai (Screener, post_prompt_url incl. senior id)
  SW->>Screener: start
  Screener->>Caller: Screener_Greeting
  Caller->>Screener: name + purpose
  Screener->>Swaig: connect_call()
  Swaig->>Swaig: create CallSession (conference name, senior id)
  Swaig-->>Screener: {response, action:[{SWML, transfer:true}]}
  Screener->>SW: transfer to SWML: ai_sidecar, join_conference(start_on_enter:false)
  SW->>Sidecar: attach to Caller leg
  Caller->>SW: waits on hold music
  Swaig->>SW: REST dial Senior (inline SWML: play, join_conference start_on_enter:true)
  SW->>Senior: rings
  SW->>Swaig: dial status callback (answered) -> seniorLegAnswered=true
  Senior->>SW: joins Conference
  SW->>Swaig: conference status callback (participant-join) -> seniorJoined=true
  Caller->>Senior: talk (Conference)
  Sidecar->>Sidecar: evaluates turns (customer_role remote-caller)
  Sidecar->>Swaig: tool_call warn_senior(scheme, why, advice, risk_score, senior_going_along)
  Swaig->>Swaig: check Whisper_Cooldown, build Warning_Whisper
  Swaig->>SW: calling.play (Senior_Leg, direction: listen)
  SW->>Senior: Warning_Whisper (private)
  Swaig->>SW: REST dial Primary_Family_Contact (Alert_Call)
  Senior->>Sidecar: "Operator, get Maria"
  Sidecar->>Swaig: tool_call add_family("Maria")
  Swaig->>SW: REST dial Maria (join_conference start_on_enter:true)
  SW->>Family: rings, joins Conference
  Senior->>SW: hangs up
  SW->>Swaig: conference status: senior leg leaves
  Swaig->>SW: end every remaining leg
```

### Call flow: Caller hangs up / Senior doesn't answer (item 1, item 2 of this update)

```mermaid
sequenceDiagram
  participant Caller
  participant SW as SignalWire
  participant DialCb as /api/telephony/dial-status
  participant ConfCb as /api/telephony/conference-status
  participant Swaig as /api/telephony/swaig (shared session store)
  participant Senior

  Note over Swaig: Case A - Caller hangs up while Senior_Leg is still ringing
  Caller->>SW: hangs up
  SW->>ConfCb: participant-leave size:0 (or caller leg ended)
  ConfCb->>Swaig: claim outcome (first writer wins) -> caller_hung_up
  Swaig->>SW: end Senior_Leg (no playback, seniorLegAnswered=false)

  Note over Swaig: Case B - Caller hangs up after Senior answered but before joining Conference
  Caller->>SW: hangs up
  SW->>ConfCb: participant-leave size:0
  ConfCb->>Swaig: claim outcome -> caller_hung_up (seniorLegAnswered=true)
  Swaig->>SW: play "The caller hung up." to Senior_Leg, then end Senior_Leg

  Note over Swaig: Case C - Senior_Leg ends before joining (declined / no-answer / dial failure)
  SW->>DialCb: calling.call.state ended/declined (seniorLegId, seniorJoined=false)
  DialCb->>Swaig: claim outcome (first writer wins) -> senior_no_answer
  Swaig->>SW: end Caller's call via REST (never left on hold)

  Note over Swaig: Race - both legs end within the same window
  SW->>ConfCb: caller leg ended
  SW->>DialCb: senior leg ended
  Note over Swaig: whichever callback's atomic claim lands first sets outcome;\nthe other sees 0 rows updated and performs no further action
```

### Call_Session state machine (hang-up ordering, Requirement 5)

**Revised for item 1 and item 2 of this update.** Two more pieces of state now matter: whether the Senior_Leg has **answered** (even if not yet joined-in-conference) and which of the two legs' terminal events is recorded **first** — the first terminal cause wins and is applied exactly once, because dial-status and conference-status callbacks are delivered independently and can race.

- **Senior_Leg answered, not yet joined** is now a real sub-state, not folded into `AwaitingSenior`. It is driven by the dial-status callback's `calling.call.state` with `call_state: "answered"` for the `seniorLegId` (per the steering doc's REST dial status shape), stored as `CallSession.seniorLegAnswered: boolean`. Note this differs from `seniorJoined`, which is only set by the Conference's `participant-join` callback (the Senior can answer the phone several seconds before SWML's `join_conference` actually seats them in the Conference — see the ~2s/~6s timings in the steering doc).
- **Caller-hangs-up-first vs Senior-leg-ends-first are now separate branches**, both reachable from `AwaitingSenior` and from the new `SeniorAnswered` sub-state:
  - Caller leg ends (or conference reports `participant-leave size:0`) before the Senior has joined → `caller_hung_up`. If `seniorLegAnswered` is true at that moment, play "The caller hung up." to the Senior_Leg before ending it (item 1); if still ringing (`seniorLegAnswered` false), just end it with no playback.
  - Senior_Leg ends (declined, 30s no-answer timeout, or dial failure) before the Senior has joined → `senior_no_answer`, and the Caller's call is ended via REST (`endCall`) rather than left on hold (item 2, Req 5.4/5.8).
- **First-terminal-cause-wins:** `CallSession.outcome` is written exactly once via the atomic conditional update described in Component 7 (`updateMany` guarded by `outcome IS NULL`); whichever callback's handler wins the race applies its resolution, and the loser's handler sees zero rows updated and takes no further action (no second whisper, no second `endCall`).

```mermaid
stateDiagram-v2
  [*] --> AwaitingSenior: Connect_Function called, Senior dial started
  AwaitingSenior --> SeniorAnswered: dial-status answered (seniorLegAnswered=true)
  AwaitingSenior --> SeniorJoined: Senior joins Conference
  SeniorAnswered --> SeniorJoined: Senior joins Conference
  AwaitingSenior --> CallerHungUpRinging: Caller leg ends / conference empty\n(seniorJoined=false, seniorLegAnswered=false)\n-> end Senior_Leg, no playback
  SeniorAnswered --> CallerHungUpAnswered: Caller leg ends / conference empty\n(seniorJoined=false, seniorLegAnswered=true)\n-> play "The caller hung up.", then end Senior_Leg
  AwaitingSenior --> SeniorNoAnswer: 30s dial timeout / dial declined / dial failed
  SeniorAnswered --> SeniorNoAnswer: Senior_Leg ends before joining Conference\n(declined after answer, or disconnects)
  SeniorNoAnswer --> SeniorNoAnswerEnded: end Caller's call via REST (never left on hold)
  SeniorJoined --> ConnectedEnded: Caller leg ends (seniorJoined=true)\n-> play "The caller hung up.", end all legs
  SeniorJoined --> SeniorLeft: Senior leaves Conference -> end every leg
  CallerHungUpRinging --> [*]: outcome = caller_hung_up
  CallerHungUpAnswered --> [*]: outcome = caller_hung_up
  SeniorNoAnswerEnded --> [*]: outcome = senior_no_answer
  ConnectedEnded --> [*]: outcome = connected
  SeniorLeft --> [*]: outcome = connected (if seniorJoined was true) or caller_hung_up otherwise
```

## Components and Interfaces

All exports are arrow-function consts with named exports; interfaces (not types) for object shapes; no enums — new state/role columns use `const` maps in `src/lib/constants.ts`, matching the existing pattern (`CALL_DISPOSITIONS`, `SUBSCRIPTION_STATES`, etc.).

### 1. `src/lib/constants.ts` (extended)

```ts
export const SUBSCRIPTION_STATES = {
  active: "active",
  pastDue: "past_due",
  canceled: "canceled",
  incomplete: "incomplete",
  trial: "trial", // NEW — Requirement 18 Trial_State
} as const;

export const CALL_OUTCOMES = {
  connected: "connected",
  messageTaken: "message_taken",
  blocked: "blocked",
  callerHungUp: "caller_hung_up",
  seniorNoAnswer: "senior_no_answer",
  forwardingInactive: "forwarding_inactive",
} as const;

export const LISTENER_TOOLS = {
  warnSenior: "warn_senior",
  replyToSenior: "reply_to_senior",
  addFamily: "add_family",
} as const;

export const WHISPER_COOLDOWN_MS = {
  warnSenior: 10_000,
  warnSeniorGoingAlong: 4_000, // gap when the Listener reports senior_going_along: true
  replyToSenior: 4_000,
} as const;

// Server-side advice map: the model picks a key, the server speaks the fixed sentence.
export const ADVICE_SENTENCES = {
  hang_up_call_known_number: "Hang up and call them back at a number you already have.",
  dont_share: "Don't give any numbers, codes or account details.",
  dont_pay: "Don't pay or buy anything on this call.",
  call_back_later: "Say you'll call back, then hang up.",
} as const;
```

### 2. `src/lib/signalwire.ts` (fix + extend)

- **Fix** `configureInboundHandler(numberId, swmlUrl, name)`: PUT body becomes `{ name, call_handler: "relay_script", call_relay_script_url: swmlUrl }`; `name` is now a required parameter (Requirement 15.1, 15.2, 15.3). Callers (`provisionProtectionNumber`) pass a non-empty name (e.g. the Senior's display name or `"Mabel Protection Number"`).
- **New REST wrappers**, all thin, all throwing `TelephonyError` on failure, all reading credentials only from env (Requirement 19.6):
  - `dialCall(params: DialCallParams): Promise<{ callId: string }>` — `POST /api/calling/calls` with `command: "dial"`.
  - `playWhisper(params: { callId: string; text: string; controlId: string }): Promise<void>` — `calling.play`, `direction: "listen"`.
  - `endCall(callId: string): Promise<void>` — `calling.end`.
  - `updatePhoneNumberName` is folded into the fixed `configureInboundHandler`.

```ts
export interface DialCallParams {
  readonly from: string;
  readonly to: string;
  readonly swml: SwmlDocument;
  readonly statusUrl: string;
  readonly statusEvents: readonly ("created" | "ringing" | "answered" | "ended")[];
  readonly timeoutSeconds?: number;
  readonly customVariables?: Record<string, string>;
}
```

### 3. `src/lib/swml.ts` (fix + extend, still 100% pure)

- **Fix** `buildUnknownCallerScreeningSwml`: replace `params: { conversation_timeout: 60 }` with `params: { inactivity_timeout: 60_000, attention_timeout: 5_000 }` (Requirement 16.1, 16.2), and build `post_prompt_url` to always include the Senior id (Requirement 17.1) — the URL itself is built by the route handler and passed in; the builder just embeds the given URL as today.
- **New:** `buildConnectTransferSwml(input: ConnectTransferInput): SwaigTransferAction` — the SWAIG response for `connect_call`, containing an inline SWML `transfer: true` document that runs `ai_sidecar` then `join_conference` (Requirement 4.1, 4.2, 6.1).
- **New:** `buildSeniorDialSwml(conferenceName: string): SwmlDocument` — `play` + `join_conference(start_on_enter: true, end_on_exit: true)` (Requirement 5.1).
- **New:** `buildFamilyDialSwml(conferenceName: string, introText: string): SwmlDocument` — short intro `play` + `join_conference(start_on_enter: true)` (Requirement 10.2).
- **New:** `buildAlertCallSwml(input: AlertCallInput): SwmlDocument` — **revised for item 3 of this update; the press-1 flow below is UNVERIFIED and needs a live test** (no SWML `prompt`/`switch`/`transfer` combination for this flow has been confirmed on a real call). SignalWire has no separate "DTMF callback"; digit collection and branching happen inline in SWML. The document is `prompt` (plays the Alert_Call line via `prompt.play: "say:..."`, `max_digits: 1`, `digit_timeout: 10` seconds — satisfying Requirement 11.4's "within 10 seconds" as the digit-collection timeout, not a separate callback wait) followed by `switch` on the prompt's own output variable `prompt_value` (set by `prompt` itself per the SWML reference, not a custom variable), with `case: { "1": [ { transfer: { dest: "<alert-join URL>" } } ] }` and a `default` that ends the call. Field names are taken verbatim from the SignalWire SWML reference pages for `prompt`, `switch`, and `transfer` (`https://signalwire.com/docs/swml/reference/calling/{prompt,switch,transfer}`): `prompt.play`, `prompt.max_digits`, `prompt.digit_timeout`, output variable `prompt_value` (the digits exactly as collected, e.g. `"1"`), `switch.variable`, `switch.case` (keyed by the literal string `"1"`), `switch.default`, `transfer.dest` (an `https://` URL triggers an HTTP POST transfer to that URL, not a hangup).

```ts
export interface AlertCallInput {
  readonly seniorName: string;
  readonly redFlagSentence: string;
  readonly alertJoinUrl: string; // e.g. https://.../api/telephony/alert-join?session=<id>&token=<secret>
}
// Illustrative shape, not exact JSON:
// [
//   { prompt: { play: "say:This is the Operator. <seniorName> is on a call that sounds like a scam: <redFlagSentence>. Press 1 to join the call now.",
//               max_digits: 1, digit_timeout: 10 } },
//   { switch: { variable: "prompt_value", case: { "1": [{ transfer: { dest: alertJoinUrl } }] }, default: [{ hangup: {} }] } }
// ]
```

- **New: `alert-join/route.ts`** (see Component 9) is the `transfer.dest` target reached only on "1". It receives the SWML `transfer` POST (the `call` context plus `vars.prompt_value`), resolves the `CallSession` from the `?session=` query param **guarded by the `?token=` Webhook_Token** (Requirement 13.5/13.6 — never trusted without the token, since a `transfer.dest` URL is otherwise guessable/replayable), and returns `join_conference(start_on_enter: true)` SWML when the session is still live, storing the resulting leg as a Family_Leg id, or `play "The call has ended."` + hangup SWML when the session has already ended or is missing (Requirement 11.7). This whole press-1 path is **UNVERIFIED — a Live_Test_Checklist entry is required before any task implementing it is marked done** (extends the Requirement 20.12 checklist; see Testing Strategy).
- **New:** `buildSidecarInstruction(input: SidecarInput): SwmlInstruction` — the `ai_sidecar` verb: `lang: "en-US"`, `direction: ["remote-caller", "local-caller"]`, `customer_role: "remote-caller"` (from `LISTENER_CUSTOMER_ROLE`), `params: { idle_timeout_ms: 700, ai_summary: true, ai_summary_prompt }`, `hints`, and `SWAIG.functions` for `warn_senior`/`reply_to_senior`/`add_family` with `SWAIG.defaults.web_hook_url` carrying the Webhook_Token (Requirement 6.2-6.6). `warn_senior` declares the parameters `scheme` (string, one short sentence, 8 words max), `why` (string, one short sentence, 8 words max), `advice` (string enum of the `ADVICE_SENTENCES` keys), `risk_score` (integer 0-100) and `senior_going_along` (boolean); it declares no free-text advice field. `sidecar_skip` is never declared (Requirement 6.6, steering rule).

```ts
export interface ConnectTransferInput {
  readonly conferenceName: string;
  readonly sidecar: SwmlInstruction; // from buildSidecarInstruction
  readonly holdUrl?: string;
}
export interface SidecarInput {
  readonly hints: readonly string[];
  readonly webHookUrl: string;
  readonly summaryPromptText: string;
}
```

### 4. `src/lib/listener-prompt.ts` (new, pure)

Builds the fixed Listener instruction text (Requirement 7): a single exported `LISTENER_PROMPT_TEXT` constant and `AI_SUMMARY_PROMPT_TEXT` constant, each a hand-written string satisfying: no example sentences, "the caller" never gendered, trust speaker labels, re-warn on going-along, no leading questions in the summary prompt. *(Live-call fixes.)* The prompt tells the Listener to fill `scheme` and `why` from the transcript only, to choose `advice` from the enum and never write advice text, and to set `senior_going_along` to true when the Senior agrees to pay, asks how to send money or starts sharing details. For `reply_to_senior` it tells the Listener to answer the Senior's actual question in one or two short sentences, say why, then give a safe next step. The prompt contains no examples; example sentences live in tests only. Verified by a unit/snapshot test (not PBT), asserting no gendered pronouns, no quoted example dialogue, the `scheme`/`why`/`advice`/`senior_going_along` instructions and the answer-the-question instruction; the existing listener prompt tests are updated in place.

### 5. `src/lib/whisper.ts` (new, pure) — Requirement 8

*Revised by live-call fixes: the Warning_Whisper is composed from `scheme`, `why` and a server-mapped advice sentence.*

```ts
export const WARNING_FALLBACK_SENTENCE = "Something about this call doesn't add up.";
export const MAX_SCHEME_WORDS = 8;
export const MAX_WHY_WORDS = 8;
export const MAX_WARNING_WORDS = 31; // a whisper has fewer than 31 words: "Operator here." (2) + 8 + 8 + the longest advice sentence (12) = 30

export interface WarningWhisperInput {
  readonly scheme?: unknown;
  readonly why?: unknown;
  readonly advice?: unknown;
}

export const resolveAdviceSentence = (advice: unknown): string => { /* ADVICE_SENTENCES[advice], else the call_back_later sentence */ };
export const buildWarningWhisper = (input: WarningWhisperInput): { text: string; redFlagSentence: string } => { /* ... */ };
export const normalizeRiskScore = (value: unknown): number | null => { /* integer 0..100, else null */ };
```

`buildWarningWhisper` runs `scheme` and `why` each through the Safety_Filter and its word cap (Requirement 8.3). A part that is missing, empty, over its cap, or rejected is dropped. If both are dropped it uses `WARNING_FALLBACK_SENTENCE`. The text is `"Operator here. " + scheme + " " + why + " " + resolveAdviceSentence(advice)`, with dropped parts omitted, and stays at 30 words or fewer (Requirement 8.4). `redFlagSentence` (the kept parts joined, or the fallback) is what the Flagged_Event and the Alert_Call line use. `normalizeRiskScore` implements Requirement 8.7. Example sentences for tests only: scheme "This sounds like someone pretending to be your doctor's office."; why "Real offices send a bill. They don't ask for bank details on a call."

### 6. `src/lib/safety-filter.ts` (new, pure) — Requirement 9

```ts
export const SAFE_DEFAULT_REPLY = "Say you'll call back, then hang up.";
export const MAX_REPLY_WORDS = 40;

export interface SafetyFilterResult {
  readonly allowed: boolean;
}

export const evaluateSafetyFilter = (message: string | null | undefined): SafetyFilterResult => { /* ... */ };
export const buildReplyWhisper = (message: string | null | undefined): string => { /* applies filter + Safe_Default + word-limit */ };
```

`evaluateSafetyFilter` *(revised by live-call fixes: intent-based, no keyword deny-list)* blocks a message only when it (a) tells or encourages the Senior to pay, send, share, buy, read out or confirm something (money, gift cards, purchases, codes, account, card or personal details), (b) vouches for the caller ("go ahead and pay", "it's fine to give them your card", "they sound legitimate", "you can trust them"), or (c) contains digit sequences that look like card, account or code numbers. Implementation: split the message into sentences; for each sentence, detect an imperative or permissive pattern (an action verb such as pay, send, wire, give, share, buy, read, confirm, provide, tell, enter, with the Senior as the actor, or a vouching phrase) and let a negation or warning context ("don't", "do not", "never", "not", "be cautious", "real offices don't", "asking for ... suspicious", a description of what the caller is doing) cancel the match for that sentence. Digit sequences are checked separately and are never cancelled by negation. Remaining behavior is unchanged: pure, deterministic, no AI call. Acceptance is two fixture lists: dangerous replies, all blocked (every case blocked before this change stays blocked), and cautionary replies, all passing, including "The caller is asking for your bank information instead of payment directly. Be cautious about sharing your bank details.", "The caller is not allowing you to pay directly and insists on your bank info, which is suspicious.", "don't give your bank details", "never pay by gift card" and "real offices don't ask for card numbers on the phone".

### 6a. Whisper overlap protection (`whisperBusyUntil`) — Requirement 8.16-8.18, 9.12

Two whispers 4 seconds apart could talk over each other, and SignalWire does not document what `calling.play` does when plays overlap, so the app avoids overlaps itself. After a successful `playWhisper`, the handler sets `CallSession.whisperBusyUntil` to now + words / 2.5 seconds + 1 second (words counted on the text actually whispered with `countWords`) through `markWhisperBusyUntil`, a single conditional `updateMany` that only writes when the stored value is null or earlier, so a slow request never shortens a newer whisper's window. A normal `warn_senior` or a `reply_to_senior` that arrives before `whisperBusyUntil` is skipped without claiming its cooldown (the Flagged_Event is still stored for `warn_senior`). A `warn_senior` with `senior_going_along` true that arrives while busy replies at once and, inside `after()`, waits until `whisperBusyUntil`, re-reads the session (ended, Senior_Leg id, answered, busy again), claims the 4 second cooldown atomically at the moment it plays, plays, and updates `whisperBusyUntil`. If `whisperBusyUntil` is more than 15 seconds away it is skipped instead of waiting.

### 7. `src/lib/cooldown.ts` (new, pure predicate) + atomic claim in Prisma (new, item 4 of this update) — Requirements 8.9-8.12, 9.7-9.10

**Revised for item 4: cooldowns and `alertCallPlaced` are now claimed atomically in the database, not just checked-then-written.** Two concurrent SWAIG webhook deliveries for the same Call_Session (SignalWire can retry or the Listener can fire two tool calls close together) must never both pass a timestamp check and both play a whisper. The pure predicate still exists for tests and for the `409`-vs-skip decision inside the handler, but the actual accept/reject decision for a real request is made by a single atomic conditional update:

```ts
export const isWithinCooldown = (now: Date, lastPlayedAt: Date | null, cooldownMs: number): boolean =>
  lastPlayedAt !== null && now.getTime() - lastPlayedAt.getTime() < cooldownMs;

// src/lib/call-session.ts (extended) — the atomic claim used by every handler that
// must act at most once: warn_senior, reply_to_senior, the Alert_Call, and the
// first-terminal-cause-wins outcome write in dial-status/conference-status.
export const claimWarnSeniorCooldown = async (
  callSessionId: string,
  now: Date,
  seniorGoingAlong = false, // live-call fix: 4s gap instead of 10s
): Promise<boolean> => {
  const cooldownMs = seniorGoingAlong ? WHISPER_COOLDOWN_MS.warnSeniorGoingAlong : WHISPER_COOLDOWN_MS.warnSenior;
  const result = await prisma.callSession.updateMany({
    where: {
      id: callSessionId,
      OR: [{ lastWarnAt: null }, { lastWarnAt: { lt: new Date(now.getTime() - cooldownMs) } }],
    },
    data: { lastWarnAt: now },
  });
  return result.count === 1; // exactly one row changed -> this request owns the whisper
};
// claimReplyCooldown mirrors this for lastReplyAt / WHISPER_COOLDOWN_MS.replyToSenior.
// claimAlertCallSlot mirrors this for alertCallPlaced: `where: { id, alertCallPlaced: false }, data: { alertCallPlaced: true }`.
// claimOutcome (used by dial-status/conference-status, item 1/2) mirrors this for outcome:
// `where: { id, outcome: null }, data: { outcome }` — first writer wins, the loser's count is 0.
```

**Failure rollback (Req 8.12, 9.10, item 4):** if the whisper's `playWhisper` REST call throws *after* a cooldown claim succeeded, the handler restores the previous value with a second conditional update that only applies if the timestamp is still exactly the one this request just wrote — `updateMany({ where: { id: callSessionId, lastWarnAt: now }, data: { lastWarnAt: previousLastWarnAt } })` — so a second request that raced in after the failed whisper and claimed a *later* `now` is never clobbered back to `previousLastWarnAt`. `previousLastWarnAt`/`previousLastReplyAt` is the value read in the same request immediately before the claim (a benign, non-atomic read is fine here: the claim itself is the only step that must be atomic, and the rollback is conditioned on this request's own claimed value still being current).

**Alert_Call dial failure (new question raised by item 4, resolved here):** `alertCallPlaced` is **restored to `false`** when the REST `dialCall` for the Alert_Call itself fails (connection refused, SignalWire 5xx, etc.), using the same "only if still exactly what I just wrote" conditional update, because a dial that never left our server never actually alerted anyone and a retry (the next `warn_senior` cooldown-cleared warning, or an explicit retry path) should be allowed to try again. `alertCallPlaced` is **not** restored once the dial request has been accepted by SignalWire (a `callId` was returned), even if the Alert_Call later goes unanswered or the Primary_Family_Contact doesn't press 1 — Requirement 11.4/11.5 already treat "no press within 10s" and "at most one Alert_Call per session" as terminal, so a successfully placed-but-unanswered Alert_Call must not trigger a second one.

Per-session, per-tool timestamps live only on `CallSession` (Component 9), so cross-session independence (Requirement 8.11, 9.9) is structural: each session has its own row, and the `updateMany` claim is always scoped `where: { id: callSessionId, ... }`.

### 8. `src/lib/call-session.ts` (new, pure) — Requirement 5 state machine

**Revised for item 1 and item 2 of this update:** `CallSessionState` now carries `seniorLegAnswered` in addition to `seniorJoined`, and the event set distinguishes which leg ended so the resolver never confuses a Caller hang-up with a Senior no-answer.

```ts
export interface CallSessionState {
  readonly seniorJoined: boolean;
  readonly seniorLegAnswered: boolean; // NEW — dial-status "answered" for the Senior_Leg, independent of Conference join
  readonly endedAt: Date | null;
}

export type HangupEvent =
  | { readonly type: "caller_leg_ended" } // Caller's inbound leg ended, or conference reported empty
  | { readonly type: "conference_empty_before_senior" }
  | { readonly type: "senior_leg_answered" } // dial-status callback: seniorLegAnswered -> true (no outcome change)
  | { readonly type: "senior_leg_ended" } // Senior_Leg terminated: declined, no-answer timeout, dial failure, or (post-join) the Senior hanging up
  | { readonly type: "senior_dial_timeout" }
  | { readonly type: "senior_dial_failed" };

export interface HangupResolution {
  readonly outcome: CallOutcome | null; // null for senior_leg_answered, which never sets an outcome
  readonly whisperToSenior: string | null; // "The caller hung up." or null
  readonly endSeniorLeg: boolean;
  readonly endFamilyLegs: boolean;
  readonly endCallerLeg: boolean; // NEW — true for senior_no_answer (Req 5.4/5.8): never leave the Caller on hold
}

export const resolveHangupOutcome = (
  state: CallSessionState,
  event: HangupEvent,
): HangupResolution => { /* pure switch, see Property 5 */ };
```

This single function is the entire implementation of Requirement 5.4-5.10, revised:

- `caller_leg_ended` / `conference_empty_before_senior` while `seniorJoined` is false ⇒ outcome `caller_hung_up`, `endFamilyLegs: false`, `endCallerLeg: false` (the Caller's own leg is already the one that ended), and:
  - `state.seniorLegAnswered === true` ⇒ `whisperToSenior: "The caller hung up."`, `endSeniorLeg: true` (item 1: play before ending because the Senior already picked up).
  - `state.seniorLegAnswered === false` ⇒ `whisperToSenior: null`, `endSeniorLeg: true` (item 1: still ringing, no one to talk to yet — end with no playback).
- `caller_leg_ended` after `seniorJoined` ⇒ `connected`, whisper "The caller hung up.", end senior + family legs, `endCallerLeg: false`.
- `senior_dial_timeout` / `senior_dial_failed` / `senior_leg_ended` while `seniorJoined` is false ⇒ outcome `senior_no_answer`, `whisperToSenior: null`, `endSeniorLeg: false` (already ending on its own), `endFamilyLegs: false`, **`endCallerLeg: true`** (item 2, Req 5.4/5.8: the Caller must never be left on hold waiting for a Senior who never joined).
- `senior_leg_ended` after `seniorJoined` (the Senior hangs up mid-call) ⇒ end every leg, outcome `connected` if `seniorJoined` was true, else `caller_hung_up` (Requirement 5.7, 5.10 — unchanged from the original design).
- `senior_leg_answered` ⇒ `outcome: null`, all four action flags `false`; it only flips `seniorLegAnswered` to `true` in the stored state and never ends a call session by itself.

**First-terminal-cause-wins is enforced by the caller of this function, not inside it.** `resolveHangupOutcome` is a pure function of the state and event it's given; the route handlers (Component 9) are responsible for atomically claiming the right to call it (via the `outcome IS NULL` conditional update in Component 7) so that exactly one of a racing `caller_leg_ended` and `senior_leg_ended` pair is ever resolved for a given `CallSession`.

### 9. Route handlers (`src/app/api/telephony/*`)

Per `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`: handlers are arrow-function named exports (`export const POST = async (...)`) in `route.ts`; POST is never cached; `after()` (from `next/server`) is used where a response should return before a non-critical side effect (e.g. storing a `FlaggedEvent` after a whisper is already dispatched) completes, matching this Next.js version's documented pattern for deferred work.

- **`inbound/route.ts` (modified).** Add a Blocked_Number check before the Known_Contact check (blocked wins, Requirement 1.5); on Unknown_Caller, build `postPromptUrl` including `senior=<seniorId>` (fixing Requirement 17.1) and pass the fixed `buildUnknownCallerScreeningSwml`.
- **`report/route.ts` (small change, live-call fix).** Already requires `?senior=`; now actually receives it because of the inbound fix above. After creating the CallRecord it runs `callSession.updateMany({ where: { inboundCallId: call, callRecordId: null }, data: { callRecordId } })`, so the sidecar end-of-call summary can find its CallRecord (Requirement 14.9). The report arrives after `connect_call`, so the session exists; if none matches, `updateMany` changes nothing and the report still succeeds.
- **`swaig/route.ts` (new).** The single endpoint for every `SWAIG.functions` webhook: `connect_call` (Screener's function, Requirement 4), and the Listener tools `warn_senior`, `reply_to_senior`, `add_family` (Requirement 6.5, 8, 9, 10). Dispatches on `function` in the request body; resolves the `CallSession` from top-level `call_id` only (with `channel_data.call_id` as fallback) (Requirement 4.6, 13.1); replies within the 3-second budget (Requirement 19.3) by doing the SignalWire REST calls synchronously but deferring the `FlaggedEvent`/log write with `after()`. **add_family gate (kept, Requirement 10.10):** `add_family` does nothing (no family dial, no Whisper) until the Senior has answered (`seniorLegAnswered` is true); it replies with a SWAIG response reporting the skip.
- **`sidecar/route.ts` (new).** Receives `ai_sidecar` lifecycle callbacks (`start`, `final`, the separate end-of-call summary POST with `conversation_summary`) — Requirement 14.2.
- **`dial-status/route.ts` (new, revised for item 1/item 2 of this update).** Receives `calling.call.state` callbacks for the Senior_Leg and Family_Leg dials (Requirement 5.2-5.4, 5.8, 10.7). For the Senior_Leg specifically: on `call_state: "answered"`, sets `seniorLegAnswered = true` (no outcome change — Requirement 5 revised, item 1). On `call_state: "ended"`/a declined/failed dial while `seniorJoined` is still false, attempts the atomic `outcome IS NULL` claim (Component 7) for `senior_no_answer` and, only if the claim succeeds, calls `endCall` on the Caller's inbound leg (item 2, Req 5.4/5.8 — the Caller must never be left on hold) and ends the Senior_Leg's own record-keeping (the leg is already ending on its own, so no redundant `endCall` is issued against it).
- **`conference-status/route.ts` (new, revised for item 1/item 2 of this update).** Receives `calling.conference` callbacks (`participant-join`, `participant-leave`, sizes) — Requirement 5.5-5.7, 5.9. On `participant-join` for the Senior's leg, sets `seniorJoined = true`. On `participant-leave` with `size: 0` while `seniorJoined` is still false, attempts the atomic `outcome IS NULL` claim for `caller_hung_up`; if the claim succeeds, reads the session's current `seniorLegAnswered` and either plays "The caller hung up." then ends the Senior_Leg (answered case, item 1) or just ends the Senior_Leg with no playback (still-ringing case, item 1). Because both this handler and `dial-status` race to claim the same `outcome IS NULL` row when the Caller and Senior legs end close together, only the handler whose `updateMany` actually changes a row proceeds past the claim (item 2's race-coverage requirement); the loser performs no action.
- **`alert-status/route.ts` (new, live-call fix).** Receives the Alert_Call's dial-status callback for the Alert_Call leg itself (answered/ended/failed, used only to know whether the Alert_Call is still ringing) — Requirement 11.4 (the 10-second no-press timeout is enforced by `prompt.digit_timeout` in the SWML itself, per item 3, not by this callback). It must ignore duplicate and out-of-order call states for the same `call_id` (Requirement 11.9): live, with the route returning 404, SignalWire retried `ringing`/`answered`/`ended` repeatedly and out of order. Each state has a rank (`created` < `ringing` < `answered` < `ended`); the handler applies a state only when its rank is higher than the last state stored for that `call_id` (an atomic conditional update on the stored state), and any state after `ended` is dropped. A duplicate or lower-rank state changes nothing, claims nothing and releases nothing.
- **`alert-join/route.ts` (new, item 3 of this update, UNVERIFIED).** The `transfer.dest` target reached when the Primary_Family_Contact presses 1 on the Alert_Call (see Component 3 above). Token-protected like every other endpoint in this list; resolves the live `CallSession` by `?session=` only after the `?token=` check passes, joins the Conference, and stores the resulting leg as a Family_Leg id, or tells the caller the call has ended.

Every one of these eight endpoints — `inbound`, `report`, `swaig`, `sidecar`, `dial-status`, `conference-status`, `alert-status`, and the new `alert-join` — requires the Webhook_Token (Requirement 13.5) via one shared helper:

```ts
// src/lib/webhook-auth.ts (new)
export const verifyWebhookToken = (request: Request | NextRequest): boolean => { /* timingSafeEqual, extracted from the duplicated logic in inbound/report */ };
export const verifySignalwireSignature = (request: Request, rawBody: string, signingKey: string): boolean => { /* HMAC-SHA1 over exact public URL + raw body, Req 13.7 */ };
```

`inbound/route.ts` additionally calls `verifySignalwireSignature` when `X-Signalwire-Signature` is present (Requirement 13.7, 13.8), since that header only arrives on SWML document requests per the steering doc.

### 10. SWAIG tool handler internals (inside `swaig/route.ts`)

```ts
interface SwaigRequest {
  readonly function: string;
  readonly argument: { readonly parsed: readonly [Record<string, unknown>] };
  readonly call_id: string; // top-level; channel_data.call_id is only a fallback
  readonly global_data?: Record<string, unknown>;
}
interface SwaigReply {
  readonly response: string;
  readonly action?: readonly unknown[];
}

const resolveCallSession = async (callId: string): Promise<CallSessionRecord | null> => { /* Prisma lookup by inboundCallId, Senior_Leg id, or any Family_Leg id */ };
const handleConnectCall = async (req, ctx): Promise<SwaigReply> => { /* Req 4 */ };
// Revised for item 4: both handlers claim the cooldown atomically before doing
// any SignalWire REST call, and roll the claim back on a whisper failure.
const handleWarnSenior = async (req, ctx): Promise<SwaigReply> => {
  /* Req 8:
     1. resolve CallSession from top-level call_id (channel_data.call_id fallback) (Req 13.1/13.2)
     2. previous = session.lastWarnAt; goingAlong = args.senior_going_along === true
     3. claimed = await claimWarnSeniorCooldown(session.id, now, goingAlong)  // 4s gap when going along, else 10s
     4. if (!claimed) return { response: "warning skipped" }  // Req 8.9, no whisper, no FlaggedEvent, no Alert_Call
     5. build Warning_Whisper via whisper.ts (scheme + why + server-mapped advice); try { await playWhisper(...) }
        catch (e) { await restoreLastWarnAt(session.id, now, previous); return failure reply (Req 19.1) }
     6. after(() => store FlaggedEvent; claim+place Alert_Call if first FlaggedEvent of session (Req 11.1, 11.5, uses claimAlertCallSlot))
     7. return { response: "warned" } */
};
const handleReplyToSenior = async (req, ctx): Promise<SwaigReply> => {
  /* Req 9: same shape as handleWarnSenior using claimReplyCooldown / lastReplyAt and safety-filter.ts */
};
const handleAddFamily = async (req, ctx): Promise<SwaigReply> => { /* Req 10, case-insensitive match against Family_Contacts */ };
```

Idempotence (Requirement 13.10, 19.4): every handler upserts a `ProcessedToolCall` row keyed by `(callSessionId, swaigRequestId)` — SignalWire tool webhooks don't carry a stable id, so the key is `(callId, function, a hash of the sorted argument JSON, a coarse time bucket)` as a best-effort dedup matching the existing `ProcessedWebhookEvent` idempotence pattern used for Stripe; on a cache hit the handler replays the stored reply without re-running side effects or touching the cooldown clock (Requirement 19.4, 19.5 — a genuinely new call from the same session still evaluates the cooldown independently). **This dedup check runs before the atomic cooldown claim in step 3 above** (item 4): a replayed/duplicate webhook delivery for the same `(callId, function, args, time bucket)` never reaches the claim at all, so it can't consume a cooldown window that a distinct, later tool call should get.

## Data Models

Prisma additions (all new models/columns; existing models shown only where changed). Role/state columns remain `String` with `const` maps, per workspace rules.

```prisma
// --- KnownContact: family/primary flags (Requirement 10, 12) ---
model KnownContact {
  // ...existing fields unchanged...
  isFamily    Boolean @default(false)
  isPrimary   Boolean @default(false)

  @@unique([seniorId, e164Number])
  // Partial-uniqueness ("at most one primary per senior") is enforced in
  // application code inside a transaction (set-primary clears all others for
  // the senior first), matching how PartnerMembership-style invariants are
  // already enforced elsewhere in this codebase rather than with a DB-level
  // partial index, since Prisma's default Postgres provider here has no
  // declarative partial-unique-index support.
}

// --- Blocked numbers (Requirement 2) ---
model BlockedNumber {
  id         String        @id @default(cuid())
  seniorId   String
  senior     SeniorProfile @relation(fields: [seniorId], references: [id], onDelete: Cascade)
  e164Number String
  createdAt  DateTime      @default(now())

  @@unique([seniorId, e164Number])
  @@map("blocked_number")
}

// --- Live call session (Requirement 4, 5, 6, 13) ---
model CallSession {
  id                String    @id @default(cuid())
  seniorId          String
  senior            SeniorProfile @relation(fields: [seniorId], references: [id], onDelete: Cascade)
  conferenceName    String    @unique
  inboundCallId     String    @unique   // the Caller's inbound leg id
  seniorLegId       String?             // set once the Senior dial returns an id
  seniorLegAnswered Boolean   @default(false) // NEW (item 1/2) — dial-status "answered" for the Senior_Leg, independent of Conference join
  seniorJoined      Boolean   @default(false)
  familyLegIds      String[]  @default([]) // Family_Leg call ids currently joined/dialing
  alertCallPlaced   Boolean   @default(false)
  outcome           String?             // one of CALL_OUTCOMES, set when the session ends
  endedAt           DateTime?
  lastWarnAt        DateTime?           // warn_senior Whisper_Cooldown anchor
  lastReplyAt       DateTime?           // reply_to_senior Whisper_Cooldown anchor
  whisperBusyUntil  DateTime?           // estimated end of the whisper now playing (play time + words / 2.5 s + 1 s)
  callRecordId      String?   @unique
  callRecord        CallRecord? @relation(fields: [callRecordId], references: [id])
  createdAt         DateTime  @default(now())

  flaggedEvents      FlaggedEvent[]

  @@index([seniorId])
  @@map("call_session")
}

// --- Flagged events (Requirement 8.6, 14) ---
model FlaggedEvent {
  id            String      @id @default(cuid())
  callSessionId String
  callSession   CallSession @relation(fields: [callSessionId], references: [id], onDelete: Cascade)
  occurredAt    DateTime    @default(now())
  redFlagSentence String
  riskScore     Int?

  @@index([callSessionId, occurredAt])
  @@map("flagged_event")
}

// --- Idempotence for SWAIG/sidecar tool calls (Requirement 13.10, 19.4) ---
model ProcessedToolCall {
  id            String   @id @default(cuid())
  callSessionId String
  dedupeKey     String   // see swaig/route.ts comment: function + arg hash + time bucket
  responseJson  String   // the exact SwaigReply JSON replayed on a repeat
  processedAt   DateTime @default(now())

  @@unique([callSessionId, dedupeKey])
  @@map("processed_tool_call")
}
```

`CallRecord.disposition` gains no new values beyond what `CALL_OUTCOMES` introduces for the live-call path; `CallRecord` keeps using `CALL_DISPOSITIONS` for the existing screener-only outcomes (`connected`, `declined`, `not_forwarded`, `unscreened`, `recording_failure`) and `CallSession.outcome` uses the new `CALL_OUTCOMES` map for the richer live-call outcomes (`connected`, `message_taken`, `blocked`, `caller_hung_up`, `senior_no_answer`, `forwarding_inactive`); the `CallSession` row's final `outcome` is copied onto its linked `CallRecord.disposition` when the session ends, keeping the dashboard's existing `CallRecord`-based queries (`src/lib/dashboard/senior.ts`, `src/lib/dashboard/caregiver.ts`) working unchanged.

`SUBSCRIPTION_STATES.trial` (Requirement 18) is stored in the existing `Subscription.state` column — no schema change beyond the const map, since `Subscription` already stores Stripe-mirrored state as a free `String`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Blocked numbers never reach the Personal_Number

*For any* Senior's Blocked_Numbers set and any Caller number drawn from that set, the SWML/dial plan the Operator_System produces for that call never contains a `connect` or `dial` instruction targeting the Personal_Number.

**Validates: Requirements 1.4, 1.5, 20.1**

### Property 2: Saved_Contact calls carry no AI verb

*For any* Senior's Known_Contacts set and any Caller number that is a Saved_Contact and not simultaneously a Blocked_Number, the SWML the Operator_System returns contains no `ai` instruction and no `ai_sidecar` instruction.

**Validates: Requirements 1.2, 1.3, 6.7, 20.2**

### Property 3: Caller classification is total and mutually exclusive

*For any* Senior's Known_Contacts and Blocked_Numbers sets and any Caller number (including unnormalizable strings), classifying the Caller yields exactly one of Saved_Contact, Blocked_Number, or Unknown_Caller, Blocked_Number is chosen whenever the number is in both sets, and an unnormalizable number is always classified as Unknown_Caller with its raw value preserved unchanged.

**Validates: Requirements 1.1, 1.5, 1.8**

### Property 4: `add_family` only ever dials the Senior's own Family_Contacts

*For any* Senior's Family_Contact list, any requested name, and any arguments supplied by the Listener, the set of numbers the Operator_System dials in response to `add_family` is a subset of that Senior's stored Family_Contact numbers, and no number appearing only in the AI's arguments or the transcript is ever dialed.

**Validates: Requirements 10.1, 10.2, 10.5, 10.6, 10.8, 10.9, 20.3**

### Property 5: Call_Session hang-up outcome is a pure function of join order and leg state

*(Revised for item 1/item 2 of this update.)* *For any* sequence of Call_Session events drawn from {senior leg answered, senior joins, caller leg ends, senior leg ends, senior dial times out, senior dial fails} and any value of `seniorLegAnswered` at the time the caller's leg ends, `resolveHangupOutcome` assigns outcome `caller_hung_up` whenever the caller's leg ends (or the conference reports empty) while `seniorJoined` is still false — playing "The caller hung up." to the Senior_Leg before ending it exactly when `seniorLegAnswered` was true, and ending it with no playback when `seniorLegAnswered` was false; assigns `connected` whenever the caller's leg ends after the senior has joined; assigns `senior_no_answer` on a dial timeout, dial failure, or the senior's own leg ending before joining, and in that case alone instructs the Caller's own leg to end (never leaving the Caller on hold); and — when the senior's own leg ends after having joined — assigns `connected` if `seniorJoined` was true and `caller_hung_up` otherwise. In every outcome but `senior_no_answer`, every other open leg of the session is instructed to end.

**Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10**

### Property 11: Exactly one terminal outcome is ever claimed per Call_Session (new, item 1/2 of this update)

*For any* Call_Session and any interleaving of a `caller_leg_ended`-type event and a `senior_leg_ended`/`senior_dial_timeout`/`senior_dial_failed`-type event arriving concurrently or in either order, the atomic `outcome IS NULL` claim succeeds for exactly one of the two competing resolutions, the session's stored `outcome` is set exactly once, and the losing event's handler performs no leg-ending, no whisper, and no further write to the session.

**Validates: Requirements 5.4, 5.5, 5.8, 5.9, 5.10, 13.10, 19.4**

### Property 12: Cooldown and Alert_Call claims are exactly-once under concurrency (new, item 4 of this update)

*For any* Call_Session and any number of concurrent `warn_senior` (respectively `reply_to_senior`) tool calls arriving within the same Whisper_Cooldown window, the atomic cooldown claim succeeds for at most one of them, so at most one Warning_Whisper (respectively reply Whisper) is ever played for that window; and *for any* Call_Session and any number of concurrent first-flag events, the atomic `alertCallPlaced` claim succeeds for at most one of them, so at most one Alert_Call is ever placed per session. *For any* claim that succeeds but is followed by a failed whisper or a failed Alert_Call dial that never reached SignalWire, the rollback restores the prior value only if no later claim has since overwritten it, so a failed attempt never permanently blocks a subsequent legitimate one and never un-blocks a claim made after it.

**Validates: Requirements 8.9, 8.10, 8.11, 8.12, 9.7, 9.8, 9.9, 9.10, 11.5, 20.6, 20.14, 20.15**

### Property 6: Warning_Whisper shape and the Safety_Filter are total, deterministic functions of their input text

*For any* `scheme`, `why` and `advice` values (including missing, empty, over-cap or filter-rejected ones), `buildWarningWhisper` returns a string of 30 words or fewer that starts with `"Operator here. "` and ends with a sentence from the fixed advice map (an unknown or missing `advice` maps to the `call_back_later` sentence), drops a failing part, and uses the fixed fallback sentence only when both parts are dropped; and the Safety_Filter blocks every reply in the dangerous fixture list (instructions to pay, send, share, buy, read out or confirm, vouching for the caller, and card/account/code-like digits) while passing every reply in the cautionary fixture list (warnings and negations, including the two replies that were wrongly blocked on live calls), and `buildReplyWhisper` falls back to the Safe_Default on any rejected, missing, empty, or over-40-word message.

**Validates: Requirements 8.1, 8.3, 8.4, 9.1, 9.3, 9.4, 9.5, 9.6, 20.4, 20.5**

### Property 7: Whisper_Cooldowns are per-session, per-tool, and independent

*For any* sequence of `warn_senior` and `reply_to_senior` calls with arbitrary timestamps across any number of Call_Sessions, the accepted Warning_Whispers within a single Call_Session are always at least 10 seconds apart, the accepted reply Whispers within a single Call_Session are always at least 4 seconds apart, a skipped call under either cooldown produces no Whisper and does not itself reset that cooldown's clock, and the accepted/skipped outcome for any call in one Call_Session never depends on the timestamps recorded in any other Call_Session. When `senior_going_along` is true the `warn_senior` gap is 4 seconds instead of 10, and the claim stays atomic.

**Validates: Requirements 8.5, 8.9, 8.10, 8.11, 8.12, 9.7, 9.8, 9.9, 9.10, 20.14**

### Property 8: A Listener_Tool request only ever acts on its own Call_Session

*For any* two distinct, concurrently active Call_Sessions and any Listener_Tool request tagged with one session's call id, resolving and acting on that request touches only that session's Senior_Leg, Family_Legs, and cooldown state, and never the other session's; a request whose call id matches no active Call_Session results in no leg being acted on and an empty SWAIG reply; and a repeated request for the same call and arguments produces the same recorded result and side effects exactly once.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.10, 19.4, 20.6**

### Property 9: The forwarding gate is exactly consent-valid AND (active OR trial-with-flag)

*For any* combination of consent validity, Subscription state (including no subscription at all), and the `TRIAL_FORWARDING` environment value (including unset or any value other than the literal string `"true"`), `isForwardingActive` returns `true` if and only if consent is valid and either the Subscription state is `active`, or the Subscription state is the Trial_State and `TRIAL_FORWARDING` is exactly `"true"`.

**Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.7, 18.10, 20.7**

### Property 10: Built SWML and callback URLs never use removed/invented fields and always carry required identifiers

*For any* inputs to the SWML builders and the phone-number configuration call, the resulting document or request body never contains a `conversation_timeout` field anywhere, the `ai` instruction's `params` uses only `inactivity_timeout`/`attention_timeout` (plus other real `ai.params` fields already in use), the phone-number update sent to SignalWire always uses `call_handler: "relay_script"` with a non-empty `name` and never includes `laml_webhooks` or `call_request_url`, and the Screener's `post_prompt_url` always contains the Senior id.

**Validates: Requirements 15.1, 15.2, 15.3, 16.1, 16.2, 17.1, 20.8**

## Property Reflection

Reviewing the twelve properties above for redundancy before finalizing (ten from the original design, plus Property 11 and Property 12 added by this update for items 1/2 and item 4):

- Property 1 (blocked never dials) and Property 2 (saved-contact has no AI) are both branches of the same classification function but validate different, non-overlapping output facts (dial targets vs. verb presence) for different input partitions (blocked vs. saved-and-not-blocked) — kept separate rather than merged, matching Requirement 20's own separate listing (20.1, 20.2).
- Property 3 (classification is total/exclusive, blocked-wins, unnormalizable→unknown) is the structural backbone Properties 1 and 2 depend on but is not implied by either of them individually (neither 1 nor 2 says anything about the Unknown_Caller branch or the unnormalizable-input edge case) — kept as its own property.
- Property 6 originally considered as two properties (one for `buildWarningWhisper`, one for the Safety_Filter) was merged into one, since both are "a pure total function over AI-supplied text with a fallback for bad input," satisfying the reflection guidance to combine properties that check structurally identical shapes over the same kind of input space.
- Property 7 (cooldown spacing) is independent of Property 6 (whisper content): a call could be correctly spaced but have malformed content, or vice versa — kept separate, matching Requirement 20.14 being listed separately from 20.4/20.5.
- Property 8 (cross-session isolation) was checked against Property 5 (hang-up state machine) for overlap: Property 5 is about a single session's internal event ordering, Property 8 is about multiple sessions never leaking into each other — different dimensions, kept separate, matching Requirement 20.6 being distinct from the (unlisted-as-a-single-number) hang-up behavior covered by unit tests in Requirement 20.16.
- Property 9 (forwarding gate with trial) subsumes the existing Property 5 from `senior-call-shield`'s design (`hasValidConsent && subscriptionState === active`) as the special case `TRIAL_FORWARDING` absent/false; this design's Property 9 **replaces** that older property in the test suite (the existing `screening-forwarding.property.test.ts` is extended in place, not duplicated — see Testing Strategy).
- Property 10 groups three Requirement-20.8-style "never invent a field / always carry an id" facts into one property because they are all instances of the same pattern (a pure function's output never contains a forbidden field, always contains a required one) across three different builders; kept as one property rather than three to avoid three near-identical "assert the JSON shape" tests.
- Property 4 (add_family subset) could be seen as "this is Requirement 20.3 unchanged" — it is restated here as its own property section because Requirement 20 only names it as a fast-check requirement, so the design must restate it as an actual correctness property with its own text per the workflow's convention.
- Property 11 (exactly-one-outcome-claim) was checked against Property 5 (hang-up state machine, now itself revised for `seniorLegAnswered`): Property 5 is about what `resolveHangupOutcome` computes given a state and a single event, a pure function with no concurrency; Property 11 is about the atomic database claim that decides which of two *concurrently arriving* events gets to call that function at all — a different layer (DB-level mutual exclusion vs. pure logic) — kept separate.
- Property 12 (cooldown/Alert_Call claims are exactly-once) was checked against Property 7 (cooldown spacing is per-session/per-tool) for overlap: Property 7 is about the *timestamps* recorded being correctly spaced given a sequence of calls; Property 12 is about *concurrent* calls at effectively the same timestamp never both succeeding — Property 7's sequential model doesn't exercise the race, so Property 12 is not implied by it and is kept separate, matching how item 4 of this update treats sequencing and concurrency as distinct concerns.
- Property 12 was also checked against Property 8 (session isolation): Property 8 is about one session's tool call never touching another session's state; Property 12 is about two tool calls *for the same session* never both winning the same claim — orthogonal axes (cross-session vs. intra-session concurrency) — kept separate.

No remaining property implies another after this pass; each targets a distinct function or a distinct cross-cutting invariant.

## Error Handling

- **SignalWire REST failures (Requirement 19.1, 19.2).** Every new `signalwire.ts` wrapper (`dialCall`, `playWhisper`, `endCall`) throws `TelephonyError` exactly like the existing wrappers. Route handlers catch it, log via a redaction helper that strips `Authorization` and any `SIGNALWIRE_API_TOKEN`-sourced value before logging (extends the existing pattern — no wrapper today logs the token, and this design keeps it that way), and reply to a SWAIG request with `{ response: "I couldn't do that right now." }` rather than throwing, so the Listener's evaluation always completes within its loop budget. A failed inbound-webhook database read returns `buildForwardingInactiveSwml()` (reusing the existing builder) rather than a 500, so the Caller always gets a graceful hangup instead of a dropped connection (Requirement 19.2).
- **Database failures when resolving a `CallSession`.** `resolveCallSession` returning `null` is not an error path — Requirement 13.2 requires silently taking no action and replying with `{}` to any `SWAIG`/sidecar request with no matching session (covers both a genuinely stale call id and a transient lookup failure, since both must fail safely rather than crash the live call).
- **Idempotent retries.** The existing `createCallRecordWithRetry` pattern (3 attempts + minimal fallback row) is reused unchanged for any new `CallRecord` writes this spec triggers; `ProcessedToolCall` upserts use the same unique-constraint-catch pattern already used in `known-contacts.ts` (`isUniqueConstraintError` against Prisma code `P2002`) to treat a race on the dedupe key as "someone else already processed this" rather than an error.
- **Alert_Call edge cases (Requirement 11.4, 11.7) — revised for item 3, UNVERIFIED.** No press-1 within the `prompt.digit_timeout` of 10 seconds falls through to the `switch`'s `default` branch and ends the Alert_Call cleanly (no error). The Conference having already ended by the time `alert-join/route.ts` receives the `transfer` POST for "1" is detected by a REST status check (or simply the missing/ended `CallSession`) before attempting to join the leg, and the caller hears "The call has ended." rather than silently failing to join. Because this entire `prompt`/`switch`/`transfer` chain has not been exercised on a real call, the task that implements it must carry a Live_Test_Checklist entry and must not be marked done until a real phone call presses 1 and actually joins the Conference (see Testing Strategy).
- **Atomic claim failures and rollback (Requirement 8.12, 9.10, 19.1 — item 4).** A failed `updateMany` claim (0 rows changed) is not an error, it's the expected "someone/something already holds this cooldown or outcome" result and the handler returns its normal skip reply. A thrown error from the *subsequent* SignalWire REST call (whisper or Alert_Call dial) after a successful claim is caught, logged with credentials redacted, and triggers the conditional rollback described in Component 7; if the rollback's own `updateMany` changes 0 rows (because a later claim has since moved the timestamp/flag forward), the rollback is simply skipped rather than retried, since overwriting a newer, valid claim would reintroduce the exact race this mechanism exists to prevent.
- **Safety_Filter false negatives are a product risk, not a code error.** The filter is a defense-in-depth layer, not a guarantee; this is called out in the module's doc comment so future maintainers don't treat a missed phrase as a bug to silently patch around rather than extend the pattern list deliberately.
- **Missing Primary_Family_Contact (Requirement 11.6).** `placeAlertCall` short-circuits to a no-op when the Senior has none, and the caller (the `warn_senior` handler) still records the `FlaggedEvent` regardless, so the Alert_Call being skippable never suppresses the warning record.

## Testing Strategy

### Unit and integration tests (mirroring the existing style in this repo)

- SWML builders (`buildConnectTransferSwml`, `buildSeniorDialSwml`, `buildFamilyDialSwml`, `buildAlertCallSwml`, `buildSidecarInstruction`, and the fixed `buildUnknownCallerScreeningSwml`) get example-based unit tests pinning exact JSON shapes, in the style of the existing `src/lib/swml.test.ts`.
- The fixed `configureInboundHandler` gets a rewritten `src/lib/signalwire.test.ts` case asserting the new `relay_script`/`name` body and the absence of `laml_webhooks`/`call_request_url` (replacing, not duplicating, the current assertion at lines 161-191).
- `src/app/actions/provisioning.test.ts` (lines ~102-230) is updated so its `configureInboundHandler` mock assertions match the new call signature `(numberId, swmlUrl, name)`.
- Route handlers `swaig/route.ts`, `sidecar/route.ts`, `dial-status/route.ts`, `conference-status/route.ts`, `alert-status/route.ts` get integration tests mocking `@/lib/prisma` and `@/lib/signalwire`, following the exact pattern already used in `src/app/api/telephony/inbound/route.test.ts` and `report/route.test.ts` (mock the Prisma surface the handler touches, build a `NextRequest`/`Request`, assert on status/body and on which mocked calls fired).
- New Server Actions for blocked numbers (`addBlockedNumber`/`removeBlockedNumber`) and family-contact flags (`setFamilyFlag`/`setPrimaryFamilyContact`) get unit tests mirroring `src/app/actions/known-contacts.test.ts`: care-link scoping, validation-before-write, duplicate/at-most-one-primary enforcement, and "no mutation on failure."
- The Listener prompt and summary prompt text (`listener-prompt.ts`) get a snapshot/assertion unit test checking the textual constraints from Requirement 7 (no "he"/"she", no quoted example sentences, summary prompt contains no `?`-ending leading questions about what the senior "did").
- `resolveHangupOutcome`'s two named scenarios in Requirement 20.16 (`caller_hung_up` before join, `connected` after join with the exact whisper text and all-legs-ended) get direct unit tests in addition to Property 5's randomized coverage.
- **New (live-call fixes):**
  - `safety-filter` tests use two fixture lists: dangerous replies (all blocked, including every case blocked before the change) and cautionary replies (all pass, including the two live failures and the negation examples).
  - `warn_senior` param and whisper-composition tests: the declared parameters, the fixed advice map for each enum value, an unknown or missing advice value, dropping a failing `scheme` or `why`, the fallback when both fail, the word cap, and the total length.
  - A going-along cooldown test: a second `warn_senior` 4 seconds after the first plays when `senior_going_along` is true and is skipped when it is false, with the claim still atomic.
  - A report-route link test: after the CallRecord is created, `callSession.updateMany` runs with `where: { inboundCallId, callRecordId: null }` and `data: { callRecordId }`, and the report still succeeds when no session matches.
  - An `alert-status` test: duplicate and out-of-order states for one `call_id` change nothing.
  - An `add_family` gate test: no dial and no Whisper before the Senior answers.
  - The listener prompt tests are updated for the new fields and the answer-the-question instruction.
- A repeat `warn_senior` call after the cooldown elapses producing an unprefixed, independent second Warning_Whisper (Requirement 20.17) gets a direct unit test.
- **New (item 1/2 of this update):** direct unit tests for `resolveHangupOutcome` covering: Caller hangs up while `seniorLegAnswered` is false (end Senior_Leg, no whisper); Caller hangs up while `seniorLegAnswered` is true but `seniorJoined` is false (whisper "The caller hung up." then end Senior_Leg); Senior_Leg ends (declined/no-answer/dial-failed) before joining (`senior_no_answer`, `endCallerLeg: true`). `dial-status/route.test.ts` and `conference-status/route.test.ts` get integration tests that simulate the two competing callbacks arriving in both orders and assert the Prisma `updateMany` claim fires with `where: { outcome: null }` and that only the winning handler calls `endCall`/`playWhisper`.
- **New (item 3 of this update, UNVERIFIED):** `buildAlertCallSwml` gets a unit test pinning the exact `prompt`/`switch` JSON shape (field names `play`, `max_digits`, `digit_timeout`, `variable: "prompt_value"`, `case: { "1": [...] }`, `default`). `alert-join/route.test.ts` (new) gets integration tests for: a live session returning `join_conference` SWML and storing a Family_Leg id; a missing/ended session returning the "The call has ended." SWML; and a request missing or with an incorrect `?token=` being rejected with HTTP 401 before the session is even looked up.
- **New (item 4 of this update):** `claimWarnSeniorCooldown`/`claimReplyCooldown`/`claimAlertCallSlot` get unit tests against a test database (or a mocked Prisma `updateMany` returning `count: 0` vs `count: 1`) confirming the claim is rejected when already held and the rollback is conditioned on the claimed value still being current.

### Property-based tests

All twelve properties above (ten original, plus Property 11 and Property 12 added by this update) are implemented with **fast-check** (already a dev dependency — `fast-check@^4.10.2`, used today in `src/lib/screening-forwarding.property.test.ts`, `src/app/actions/partner-billing.property.test.ts`, and others), each as a single `fc.assert(fc.property(...), { numRuns: 100 })` or greater, tagged in a comment as:

```ts
// Feature: live-call-protection, Property N: <property text>
```

| Property | New/updated test file |
|---|---|
| 1, 2, 3 (classification) | `src/lib/call-classification.property.test.ts` (new; the classification logic itself is extracted from `inbound/route.ts` into a pure `classifyCaller` helper in a new `src/lib/call-classification.ts` so it is testable without mocking Prisma) |
| 4 (`add_family` subset) | `src/lib/add-family.property.test.ts` (new, against a pure `resolveFamilyDialTargets(familyContacts, name, conferenceMembers)` helper factored out of the SWAIG handler) |
| 5 (hang-up state machine) | `src/lib/call-session.property.test.ts` (new, against `resolveHangupOutcome`) |
| 6 (whisper + safety filter) | `src/lib/whisper.property.test.ts`, `src/lib/safety-filter.property.test.ts` (new) |
| 7 (cooldowns) | `src/lib/cooldown.property.test.ts` (new, generating sequences of `{ sessionId, tool, timestamp }` across multiple synthetic session ids) |
| 8 (session isolation) | `src/app/api/telephony/swaig/route.property.test.ts` (new, generating two sessions' worth of mocked Prisma state and interleaved tool-call call ids) |
| 9 (forwarding gate + trial) | `src/lib/screening-forwarding.property.test.ts` (**extended in place**: the existing `subscriptionStateValues` array gains `SUBSCRIPTION_STATES.trial`, and the property gains a `TRIAL_FORWARDING` env-value dimension via `vi.stubEnv`/direct parameter injection, per the "model MUST update existing tests" requirement) |
| 10 (SWML/REST shape, no invented fields) | `src/lib/swml.property.test.ts`, `src/lib/signalwire.property.test.ts` (new, generating arbitrary valid inputs to each builder/wrapper and asserting the forbidden/required fields) |
| 11 (exactly-one outcome claim, new) | `src/lib/call-session.property.test.ts` (extended: generates interleaved `caller_leg_ended`/`senior_leg_ended`-family events against a simulated `outcome` column with the `updateMany`-style guard, asserting exactly one resolution wins) |
| 12 (cooldown/Alert_Call claims exactly-once under concurrency, new) | `src/lib/cooldown.property.test.ts` (extended: generates concurrent/near-simultaneous `{ sessionId, tool, timestamp }` batches and asserts at most one claim per batch per session/tool succeeds, plus a rollback sub-property: a claim followed by a simulated whisper failure restores the prior value only when no newer claim exists) |

Each property test generates its own domain-appropriate arbitraries (e.g. `fc.webUrl()`/`fc.string()` for hints and prompt text, `fc.array(fc.record({ e164Number: ..., isFamily: fc.boolean(), isPrimary: fc.boolean() }))` for contact lists, `fc.constantFrom(...)` over the finite `SUBSCRIPTION_STATES` + `TRIAL_FORWARDING` value space) rather than one shared generator module, matching the existing per-file arbitrary style in this repo.

### Mock strategy for SignalWire (Requirement 20.9)

Every unit, integration, and property test mocks `@/lib/signalwire` (via `vi.mock`) and `@/lib/prisma` exactly as the existing tests do (`vi.fn()` surfaces assigned per method, reset in `beforeEach`). No test in the automated suite makes a network call; `fetch` is never left unmocked in a telephony-adjacent test file. This mirrors `src/lib/signalwire.test.ts`'s own pattern of mocking global `fetch` for the REST wrapper's own unit tests, and `inbound/route.test.ts`/`report/route.test.ts`'s pattern of mocking `@/lib/prisma` one level up.

### Live-call verification (Requirement 20.11, 20.12, 20.13)

Automated tests validate logic; they cannot validate that SignalWire actually does what its docs say. Each task that changes call behavior carries a **Live_Test_Checklist** entry, written in the exact table format used in `docs/day-1-call-spike.md` (`# | Result | Notes`), and that task is marked done only once its checklist row is a real-phone-call ✅ Pass. The checklist items required by Requirement 20.12 map onto distinct tasks:

| Checklist item | Exercises |
|---|---|
| Saved_Contact call rings through, no listener | Property 2 + inbound route fix |
| Blocked_Number call never rings the Senior | Property 1 |
| Unknown_Caller screened and connected via `connect_call` into the Conference | `swaig/route.ts` connect_call, `buildConnectTransferSwml` |
| Warning_Whisper heard only by the Senior | `playWhisper`, whisper builder |
| `reply_to_senior` | Safety_Filter + whisper |
| `add_family` for a listed name | Property 4 happy path |
| `add_family` for an unlisted name | Property 4 no-match branch |
| **Alert_Call with press 1 (UNVERIFIED — item 3 of this update; no automated test can confirm `prompt`/`switch`/`transfer` actually behaves this way on a real call)** | `buildAlertCallSwml`, `alert-join/route.ts` |
| Caller hangs up while Senior_Leg is still ringing → Senior_Leg ends with no whisper, `caller_hung_up` (new, item 1) | Property 5, Property 11 |
| Caller hangs up after Senior answered but before joining the Conference → "The caller hung up." whispered then Senior_Leg ends, `caller_hung_up` (new, item 1) | Property 5, Property 11 |
| Caller hangs up after Senior joins → "The caller hung up.", all legs end, `connected` | Property 5 |
| Senior_Leg declined/no-answer/dial-failed before joining → Caller's call is ended via REST (never left on hold), `senior_no_answer` (revised, item 2) | Property 5, Property 11 |
| Second `warn_senior` after 10s plays; one inside 10s is skipped with no Alert_Call | Property 7, Property 12 |
| Two near-simultaneous `warn_senior` tool calls for the same session produce exactly one Warning_Whisper (new, item 4) | Property 12 |
| Family no-answer | `add_family` dial-failure branch |
| Summary and FlaggedEvents appear on the dashboard, with a readable outcome label | Dashboard label map (see below) |

This is the same checklist shape already proven out in the day-1 spike (T1-T8), extended to the app's own endpoints instead of the throwaway logger. The Alert_Call press-1 row is new and unverified; it must pass on a real call, with both the "1 pressed" and "no press / wrong digit" branches checked, before any task implementing `buildAlertCallSwml` or `alert-join/route.ts` is marked done.

### Demo trial-state script (new, this update)

`scripts/set-trial.ts`, run via a new `npm run set-trial -- <seniorEmail>` script entry in `package.json`, is the only way to put a Senior into Trial_State for a demo, since this repo has no seed script. It:

1. Refuses to run at all unless `process.env.TRIAL_FORWARDING === "true"` (matching `isTrialForwardingEnabled`'s own check — Requirement 18.7), printing an error and exiting non-zero otherwise.
2. Looks up the Senior by email (or id), fails loudly if not found.
3. Writes `SUBSCRIPTION_STATES.trial` onto that Senior's `Subscription.state` (creating a minimal `Subscription` row with no `stripeSubscriptionId`-backed billing if none exists yet — demo-only, so it intentionally bypasses Stripe).
4. Calls the existing `regateForwarding(seniorId)` helper (`src/app/actions/family-billing.ts`) so `SeniorProfile.forwardingActive` is recomputed through the single `isForwardingActive` predicate rather than being set directly — this script is not a second gate, it just drives the one gate's inputs.
5. Logs the resulting `forwardingActive` value and exits 0.

It is documented in the design and must also be documented in the README and `.env.example` (new or existing env-example file) as: demo-only, requires `TRIAL_FORWARDING=true`, never to be run against a production database. This satisfies Requirement 18.11's documentation requirement with an actual runnable tool instead of only a Server Action, since a demo operator running this from a terminal is simpler than wiring up an authenticated admin UI action for a feature that must stay disabled in production.

### Dashboard outcome labels (new, this update)

The Caregiver_Dashboard (`src/app/(dashboard)/caregiver/page.tsx`, `CallRecordRow`) currently renders `record.disposition` as a raw string (`<span>Disposition: {record.disposition}</span>`, no label mapping exists today — confirmed by reading `src/lib/dashboard/caregiver.ts` and the page component). Once `CallSession.outcome` is copied onto `CallRecord.disposition` (see Data Models), the dashboard must show a human label for every value in `CALL_OUTCOMES` (`connected`, `message_taken`, `blocked`, `caller_hung_up`, `senior_no_answer`, `forwarding_inactive`) in addition to the pre-existing `CALL_DISPOSITIONS` values (`connected`, `declined`, `not_forwarded`, `unscreened`, `recording_failure`) that already reach this same column. A single label map covers both:

```ts
// src/lib/dashboard/disposition-labels.ts (new)
const DISPOSITION_LABELS: Record<string, string> = {
  connected: "Connected",
  declined: "Declined",
  not_forwarded: "Not forwarded",
  unscreened: "Not screened",
  recording_failure: "Recording failed",
  message_taken: "Message taken",
  blocked: "Blocked",
  caller_hung_up: "Caller hung up",
  senior_no_answer: "No answer",
  forwarding_inactive: "Forwarding inactive",
};

export const labelForDisposition = (disposition: string): string =>
  DISPOSITION_LABELS[disposition] ?? disposition; // fallback: show the raw value rather than throwing or hiding the row
```

`CallRecordRow` imports `labelForDisposition` and renders `Disposition: {labelForDisposition(record.disposition)}` instead of the raw string; the `SeniorDetail`/`CallRecordView` type (`src/lib/dashboard/caregiver.ts`) is untouched since it already types `disposition: CallDisposition` as a string union — `labelForDisposition` accepts the wider `string` type specifically so it tolerates any new `CALL_OUTCOMES` value without an import-level type change. A unit test (`src/lib/dashboard/disposition-labels.test.ts`) asserts every key of `CALL_DISPOSITIONS` and `CALL_OUTCOMES` maps to a non-empty label and that an unrecognized string falls back to itself rather than throwing or rendering `undefined`.

### Existing tests requiring migration (Requirement 19.10 pattern, applied to this spec's own fixes)

- `src/lib/signalwire.test.ts:161-191` — update the `configureInboundHandler` body assertion from the `laml_webhooks`/`call_request_url` shape to `relay_script`/`call_relay_script_url`/`name`.
- `src/app/actions/provisioning.test.ts:~102-230` — update the `configureInboundHandler` mock call-signature assertions to include the new `name` argument.
- `src/lib/swml.test.ts:44-76` — update the `buildUnknownCallerScreeningSwml` assertion from `{ conversation_timeout: 60 }` to `{ inactivity_timeout: 60_000, attention_timeout: 5_000 }`.
- `src/app/api/telephony/inbound/route.test.ts` — extend `buildPostPromptUrl`'s expected query string to include `senior=<id>`, and add cases for the new Blocked_Number-before-Known_Contact precedence and the conference/sidecar SWML now returned for Unknown_Caller instead of the bare `ai` block.
- `src/lib/screening-forwarding.property.test.ts` — extended in place (see Property 9 row above) rather than superseded by a new file, since it is the same predicate under test.
- `src/app/(dashboard)/caregiver/page.tsx` (new, this update) — the raw `Disposition: {record.disposition}` rendering (currently line 82) is replaced with `labelForDisposition(record.disposition)`; no prior test pinned the raw-string rendering, so this is a new assertion rather than a migration.
