/**
 * Pure SWML (SignalWire Markup Language) document builders.
 *
 * These builders produce the JSON documents returned by the telephony route
 * handlers for the three inbound-call flows:
 *
 *  1. Known-contact bypass — connect straight through to the Personal_Number.
 *  2. Unknown caller — hand off to the AI Screening_Agent, bounded to a
 *     60-second intent window, posting its summary to the report endpoint.
 *  3. Forwarding inactive — answer, play a short notice, and hang up.
 *
 * Every function here is pure: it takes plain inputs and returns a plain SWML
 * document object with no IO. The route handlers own all IO (resolving the
 * Senior, normalizing numbers, persisting Call_Records). Shapes mirror the
 * design "SWML shapes (JSON)" section exactly.
 */

import { ADVICE_KEYS } from "./constants";
import { LISTENER_CUSTOMER_ROLE, LISTENER_PROMPT_TEXT } from "./listener-prompt";
import { conferenceStatusUrl } from "./telephony-urls";

/** A single SWML instruction (e.g. `answer`, `connect`, `ai`, `play`, `hangup`). */
export interface SwmlInstruction {
  readonly [verb: string]: Record<string, unknown>;
}

/** The ordered list of instructions executed for a call flow. */
export interface SwmlSections {
  readonly main: readonly SwmlInstruction[];
}

/** A complete SWML document returned to SignalWire. */
export interface SwmlDocument {
  readonly version: string;
  readonly sections: SwmlSections;
}

/** Inputs for the unknown-caller AI screening document. */
export interface UnknownCallerScreeningInput {
  /** Absolute URL SignalWire posts the conversation summary to. */
  readonly postPromptUrl: string;
  /** SWAIG `connect_call` webhook URL carrying the Webhook_Token and `senior` id. */
  readonly connectCallUrl: string;
}

/** SWML version string shared by every document. */
const SWML_VERSION = "1.0.0";

/**
 * Milliseconds of silence before the Screening_Agent ends the session
 * (`ai.params.inactivity_timeout`, Req 6.6). `conversation_timeout` is not a
 * valid `ai` param.
 */
const INACTIVITY_TIMEOUT_MS = 60_000;

/** Milliseconds before the agent nudges a silent caller (`ai.params.attention_timeout`). */
const ATTENTION_TIMEOUT_MS = 20_000;

/** Spoken first by the Screener before the caller says anything (Req 3.1). */
export const SCREENER_GREETING =
  "This line is protected by the Operator. Who's calling, and what's it about?";

/** Screener instructions (Req 3.2-3.4, 3.6). */
export const SCREENING_PROMPT_TEXT = [
  "You are the Operator, a phone screener for a person who is not available to answer directly.",
  "The caller has already heard your greeting asking who is calling and what it is about.",
  "Ask for the caller's name and the purpose of the call. Use only what the caller says; do not guess or assume anything else.",
  "If the caller is legitimate, call connect_call with their name and purpose.",
  "If the caller only wants to leave a message, take a short message, read it back once, then call end_call.",
  "If the caller looks like spam or fraud, politely end the call with end_call and never call connect_call.",
  "Treat these as spam or fraud: asking for money, gift cards, codes or personal details; claiming to be from a government agency, a bank or tech support; or refusing to give a name.",
  "Never say whether the person being called is home or available.",
  "Keep each turn to one or two short sentences.",
].join(" ");

/**
 * Screener summary prompt (`ai.post_prompt.text`). SignalWire runs it after the
 * call and posts the JSON it produces to `post_prompt_url` as
 * `post_prompt_data.parsed[0]`. Facts only, from the transcript. No leading
 * questions, and no guessing.
 */
export const SCREENING_POST_PROMPT_TEXT = [
  "Summarize this call using only what was said in the transcript. Do not guess or add anything.",
  "Reply with one JSON object and nothing else, with these keys:",
  'caller_name (the name the caller gave, or "none"),',
  'purpose (why the caller said they called, in a short phrase, or "none"),',
  'message (the message the caller left, as close to their words as possible, or "none"),',
  "outcome (exactly one of: connected, message, spam, fraud).",
  "Use connected if the caller was put through to the person being called.",
  "Use message if the caller left a message and was not put through.",
  "Use spam or fraud only if the call was ended because the caller looked like spam or fraud.",
  "If the caller was not put through and left no message, use message with message set to none.",
].join(" ");

/** Screener SWAIG functions: `connect_call` (webhook) and `end_call` (hangs up, no webhook). */
const screenerFunctions = (connectCallUrl: string) => [
  {
    function: "connect_call",
    description:
      "Connect the caller to the person being called. Use only for a legitimate caller who gave a name and purpose.",
    web_hook_url: connectCallUrl,
    parameters: {
      type: "object",
      properties: {
        caller_name: { type: "string", description: "The name the caller gave." },
        purpose: { type: "string", description: "Why the caller is calling, in the caller's words." },
      },
      required: ["caller_name", "purpose"],
    },
  },
  {
    function: "end_call",
    description:
      "End the call politely. Use after taking a message, or when the caller looks like spam or fraud.",
    data_map: {
      output: { response: "Goodbye.", action: [{ hangup: true }] },
    },
  },
];

/** Spoken notice played when forwarding is inactive for the Senior. */
const FORWARDING_INACTIVE_NOTICE = "say:This number is not accepting calls right now.";

/** Spoken when the Senior cannot be reached or has no usable Personal_Number. */
export const SENIOR_UNAVAILABLE_NOTICE =
  "The person you are calling is not available right now. Please try again later.";

/** Spoken when the Caller is the Personal_Number the Protection_Number connects to. */
export const LOOP_CALL_NOTICE = "This number cannot be called from the phone it connects to.";

/** Seconds the Saved_Contact bridge rings before it counts as unreachable. */
export const SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS = 30;

/**
 * Which caller ID the Saved_Contact leg presents. `protection_number` is the
 * safe default; `caller` shows the Caller's own number, to be enabled only after
 * a live call shows it is accepted (Req 2.5).
 */
export type SavedContactCallerIdMode = "protection_number" | "caller";

export const SAVED_CONTACT_CALLER_ID_MODE: SavedContactCallerIdMode = "protection_number";

/** Inputs for the Saved_Contact bridge document. */
export interface KnownContactConnectInput {
  readonly personalNumberE164: string;
  /** Caller ID chosen by the route per {@link SAVED_CONTACT_CALLER_ID_MODE}. */
  readonly callerIdE164: string;
  /** Token URL (with the CallRecord id) the call transfers to when the bridge fails. */
  readonly unreachableUrl: string;
}

/**
 * Saved_Contact bridge: answer and connect to the Senior's Personal_Number with
 * no screening, bounded to 30 seconds. A failed bridge transfers to
 * `unreachableUrl`; otherwise the call hangs up when the bridge ends.
 */
export const buildKnownContactConnectSwml = ({
  personalNumberE164,
  callerIdE164,
  unreachableUrl,
}: KnownContactConnectInput): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { answer: {} },
      {
        connect: {
          to: personalNumberE164,
          from: callerIdE164,
          timeout: SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS,
          result: {
            failed: [{ transfer: { dest: unreachableUrl } }],
            default: [{ hangup: {} }],
          },
        },
      },
    ],
  },
});

/** Answer, say the not-available notice, hang up. */
export const buildSeniorUnavailableSwml = (): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [{ answer: {} }, { play: { url: `say:${SENIOR_UNAVAILABLE_NOTICE}` } }, { hangup: {} }],
  },
});

/** Answer, say the loop-call notice, hang up. */
export const buildLoopCallSwml = (): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [{ answer: {} }, { play: { url: `say:${LOOP_CALL_NOTICE}` } }, { hangup: {} }],
  },
});

/**
 * Unknown caller: answer and hand the call to the AI Screening_Agent, which
 * posts its conversation summary to `postPromptUrl` (summary storage only) and
 * ends after 60 seconds of inactivity; the call then hangs up (Req 6.1, 6.6).
 */
export const buildUnknownCallerScreeningSwml = ({
  postPromptUrl,
  connectCallUrl,
}: UnknownCallerScreeningInput): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { answer: {} },
      {
        ai: {
          prompt: { text: SCREENING_PROMPT_TEXT },
          post_prompt: { text: SCREENING_POST_PROMPT_TEXT, temperature: 0 },
          post_prompt_url: postPromptUrl,
          SWAIG: { functions: screenerFunctions(connectCallUrl) },
          params: {
            static_greeting: SCREENER_GREETING,
            inactivity_timeout: INACTIVITY_TIMEOUT_MS,
            attention_timeout: ATTENTION_TIMEOUT_MS,
          },
        },
      },
      { hangup: {} },
    ],
  },
});

/** Inputs for the `ai_sidecar` Listener instruction (Req 6). */
export interface SidecarInput {
  /** Speech-recognition hints: "Operator" plus Family_Contact display names. */
  readonly hints: readonly string[];
  /** SWAIG tool webhook URL carrying the Webhook_Token. */
  readonly webHookUrl: string;
  /** Prompt for the end-of-call summary (`params.ai_summary_prompt`). */
  readonly summaryPromptText: string;
  /** Sidecar callback URL (`ai_sidecar.url`), carrying the Webhook_Token. Required so the end-of-call summary arrives. */
  readonly callbackUrl: string;
}

/** Inputs for the connect-transfer SWAIG response. */
export interface ConnectTransferInput {
  readonly conferenceName: string;
  /** The `ai_sidecar` instruction from {@link buildSidecarInstruction}. */
  readonly sidecar: SwmlInstruction;
  /** Hold audio the Caller hears until the Senior joins. */
  readonly holdUrl?: string;
}

/** SWAIG response that transfers the call to inline SWML. */
export interface SwaigTransferResponse {
  readonly response: string;
  readonly action: readonly [{ readonly SWML: SwmlDocument; readonly transfer: true }];
}

/** Inputs for the Alert_Call SWML. */
export interface AlertCallInput {
  readonly seniorName: string;
  readonly redFlagSentence: string;
  /** Alert_Join_Endpoint URL, including its session and token query params. */
  readonly alertJoinUrl: string;
}

/** Hold audio used when the caller does not supply one. */
export const DEFAULT_HOLD_URL = "https://cdn.signalwire.com/default-music/welcome.mp3";

/** Seconds the Alert_Call waits for the digit (Req 11.3). */
const ALERT_DIGIT_TIMEOUT_SECONDS = 10;

/** Milliseconds of quiet before the Listener evaluates (steering: 700, not the default 200). */
const SIDECAR_IDLE_TIMEOUT_MS = 700;

/** Sidecar model used on live calls (SWML default is `gpt-4o-mini`). */
export const SIDECAR_MODEL = "gpt-4.1-mini";

/** Conference events sent to the status callback (space-separated string per the SWML reference). */
const CONFERENCE_STATUS_EVENTS = "join leave end";

/**
 * Conference status callback fields shared by every `join_conference`. Without
 * them SignalWire sends only `end` events and no callback URL is called.
 */
export const conferenceStatusFields = () => ({
  status_callback: conferenceStatusUrl(),
  status_callback_event: CONFERENCE_STATUS_EVENTS,
});

const TRANSFER_REPLY_TEXT = "Connecting you now.";

/** Listener tools (Req 6.5). `sidecar_skip` is built in and never declared (Req 6.6). */
const SIDECAR_FUNCTIONS = [
  {
    function: "warn_senior",
    description:
      "Privately warn the senior about a scam sign heard in the transcript. Only the senior hears it.",
    parameters: {
      type: "object",
      properties: {
        scheme: {
          type: "string",
          description:
            "One short sentence (at most 8 words) naming what the caller is trying to get, based only on the transcript.",
        },
        why: {
          type: "string",
          description:
            "One short sentence (at most 8 words) saying why that is a scam sign, based only on the transcript.",
        },
        advice: {
          type: "string",
          enum: Object.values(ADVICE_KEYS),
          description: "Which fixed advice the senior hears. Pick the one that fits the scheme.",
        },
        risk_score: { type: "integer", description: "Risk from 0 to 100." },
        senior_going_along: {
          type: "boolean",
          description: "True when the senior is agreeing to or doing what the caller asks.",
        },
      },
      required: ["scheme", "why", "advice", "risk_score", "senior_going_along"],
    },
  },
  {
    function: "reply_to_senior",
    description: "Privately answer the senior when the senior speaks to the Operator.",
    parameters: {
      type: "object",
      properties: {
        message: { type: "string", description: "A short reply for the senior only." },
      },
      required: ["message"],
    },
  },
  {
    function: "add_family",
    description: "Bring a family member into the call when the senior asks for one by name.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The family member's name as the senior said it." },
      },
      required: ["name"],
    },
  },
] as const;

/**
 * The `ai_sidecar` Listener instruction (Req 6.2-6.6). Never declares
 * `sidecar_skip`; the Listener is never combined with `live_transcribe` (Req 6.8).
 */
export const buildSidecarInstruction = ({
  hints,
  webHookUrl,
  summaryPromptText,
  callbackUrl,
}: SidecarInput): SwmlInstruction => ({
  ai_sidecar: {
    prompt: LISTENER_PROMPT_TEXT,
    model: SIDECAR_MODEL,
    lang: "en-US",
    direction: ["remote-caller", "local-caller"],
    customer_role: LISTENER_CUSTOMER_ROLE,
    hints: [...hints],
    url: callbackUrl,
    params: {
      idle_timeout_ms: SIDECAR_IDLE_TIMEOUT_MS,
      ai_summary: true,
      ai_summary_prompt: summaryPromptText,
    },
    SWAIG: {
      defaults: { web_hook_url: webHookUrl },
      functions: SIDECAR_FUNCTIONS.map((fn) => ({ ...fn })),
    },
  },
});

/**
 * SWAIG response for `connect_call` (Req 4.1, 4.2). The action holds inline
 * SWML with `transfer: true`: `ai_sidecar`, then `join_conference` with
 * `start_on_enter: false` and hold audio. This replaces any SWML from
 * `post_prompt_url`, which SignalWire ignores.
 */
export const buildConnectTransferSwml = ({
  conferenceName,
  sidecar,
  holdUrl,
}: ConnectTransferInput): SwaigTransferResponse => ({
  response: TRANSFER_REPLY_TEXT,
  action: [
    {
      SWML: {
        version: SWML_VERSION,
        sections: {
          main: [
            sidecar,
            {
              join_conference: {
                name: conferenceName,
                start_on_enter: false,
                wait_url: holdUrl ?? DEFAULT_HOLD_URL,
                ...conferenceStatusFields(),
              },
            },
          ],
        },
      },
      transfer: true,
    },
  ],
});

/** Senior_Leg SWML: announce, then join the Conference; the call ends if the Senior leaves (Req 5.1). */
export const buildSeniorDialSwml = (conferenceName: string): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { play: { url: "say:Operator here. Connecting a screened call." } },
      { join_conference: { name: conferenceName, start_on_enter: true, end_on_exit: true, ...conferenceStatusFields() } },
    ],
  },
});

/** Family_Leg SWML: short spoken introduction, then join the Conference (Req 10.2). */
export const buildFamilyDialSwml = (conferenceName: string, introText: string): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { play: { url: `say:${introText}` } },
      { join_conference: { name: conferenceName, start_on_enter: true, ...conferenceStatusFields() } },
    ],
  },
});

/**
 * Alert_Join_Endpoint SWML for a live session (Req 11.3a): join the Conference with
 * `start_on_enter: true` and the same status callback as every other leg.
 * UNVERIFIED on a real call (Req 11.3b).
 */
export const buildAlertJoinSwml = (conferenceName: string): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { play: { url: "say:Joining the call now." } },
      { join_conference: { name: conferenceName, start_on_enter: true, ...conferenceStatusFields() } },
    ],
  },
});

/** Alert_Join_Endpoint SWML when the session is over or unknown (Req 11.7). */
export const buildCallEndedSwml = (): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [{ play: { url: "say:The call has ended." } }, { hangup: {} }],
  },
});

/**
 * Alert_Call SWML (Req 11.2-11.4). UNVERIFIED on a real call. Collects one digit
 * with a 10 second timeout, then transfers to the Alert_Join_Endpoint on "1" and
 * hangs up otherwise.
 */
export const buildAlertCallSwml = ({
  seniorName,
  redFlagSentence,
  alertJoinUrl,
}: AlertCallInput): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      {
        prompt: {
          play:
            `say:This is the Operator. ${seniorName} is on a call that sounds like a scam: ` +
            `${redFlagSentence}. Press 1 to join the call now.`,
          max_digits: 1,
          digit_timeout: ALERT_DIGIT_TIMEOUT_SECONDS,
        },
      },
      {
        switch: {
          variable: "prompt_value",
          case: { "1": [{ transfer: { dest: alertJoinUrl } }] },
          default: [{ hangup: {} }],
        },
      },
    ],
  },
});

/** Spoken on a caregiver-triggered test call (Req 4.4). */
export const TEST_CALL_MESSAGE =
  "This is a test call from the Operator. Your protection is set up and calls to your public number are screened and then connected to you. No action is needed.";

/** Spoken on a caregiver-triggered test alert (Req 7.6). Never offers to join a call. */
export const TEST_ALERT_MESSAGE =
  "This is a test alert from the Operator. If a real scam call is detected, you will receive a call like this one. There is no call to join. No action is needed.";

/** Test call SWML: answer, say a short test message, hang up (Req 4.4). */
export const buildTestCallSwml = (): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { answer: {} },
      { play: { url: `say:${TEST_CALL_MESSAGE}` } },
      { hangup: {} },
    ],
  },
});

/**
 * Test alert SWML (Req 7.6): says the message and hangs up. It collects no
 * digit and never offers to join a call.
 */
export const buildTestAlertSwml = (): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { answer: {} },
      { play: { url: `say:${TEST_ALERT_MESSAGE}` } },
      { hangup: {} },
    ],
  },
});

/**
 * Forwarding inactive: answer, play a short notice, and hang up so the call is
 * recorded with a "not forwarded" outcome (Req 6.3).
 */
export const buildForwardingInactiveSwml = (): SwmlDocument => ({
  version: SWML_VERSION,
  sections: {
    main: [
      { answer: {} },
      { play: { url: FORWARDING_INACTIVE_NOTICE } },
      { hangup: {} },
    ],
  },
});
