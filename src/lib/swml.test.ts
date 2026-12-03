import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildAlertCallSwml,
  buildConnectTransferSwml,
  buildFamilyDialSwml,
  buildForwardingInactiveSwml,
  buildKnownContactConnectSwml,
  buildLoopCallSwml,
  buildSeniorUnavailableSwml,
  LOOP_CALL_NOTICE,
  SENIOR_UNAVAILABLE_NOTICE,
  SAVED_CONTACT_CALLER_ID_MODE,
  SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS,
  TEST_CALL_MESSAGE,
  buildSeniorDialSwml,
  buildSidecarInstruction,
  buildTestAlertSwml,
  buildTestCallSwml,
  buildUnknownCallerScreeningSwml,
  SCREENING_POST_PROMPT_TEXT,
  SCREENING_PROMPT_TEXT,
} from "./swml";

// Unit tests for the pure SWML document builders (task 5.2 / 5.3). Each builder
// is pure, so these assertions pin down the exact JSON shape returned to
// SignalWire for every inbound-call flow described in the design.
// Validates: Requirements 5.4, 6.1, 6.3

const SWML_VERSION = "1.0.0";

const CALLBACK_URL = "https://mabel.example.com/api/telephony/sidecar?token=cb";
const STATUS_CALLBACK = "https://mabel.example.com/api/telephony/conference-status?token=s3cret";

beforeEach(() => {
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "s3cret");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("buildKnownContactConnectSwml", () => {
  it("answers and connects with a 30 s timeout and an unreachable transfer", () => {
    const doc = buildKnownContactConnectSwml({
      personalNumberE164: "+15125550123",
      callerIdE164: "+15125550100",
      unreachableUrl: "https://x/unreachable?record=r1",
    });

    expect(doc).toEqual({
      version: SWML_VERSION,
      sections: {
        main: [
          { answer: {} },
          {
            connect: {
              to: "+15125550123",
              from: "+15125550100",
              timeout: 30,
              result: {
                failed: [{ transfer: { dest: "https://x/unreachable?record=r1" } }],
                default: [{ hangup: {} }],
              },
            },
          },
        ],
      },
    });
  });

  it("presents the given caller ID for both caller ID modes", () => {
    const protectionNumber = "+15125550100";
    const callerNumber = "+15125550199";
    const connectOf = (callerIdE164: string) =>
      (
        buildKnownContactConnectSwml({
          personalNumberE164: "+15125550123",
          callerIdE164,
          unreachableUrl: "https://x/u",
        }).sections.main[1] as { connect: { from: string } }
      ).connect;

    expect(connectOf(protectionNumber).from).toBe(protectionNumber);
    expect(connectOf(callerNumber).from).toBe(callerNumber);
  });

  it("defaults to the protection_number caller ID mode with a 30 s timeout", () => {
    expect(SAVED_CONTACT_CALLER_ID_MODE).toBe("protection_number");
    expect(SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS).toBe(30);
  });

  it("has no screening or sidecar verb", () => {
    const doc = buildKnownContactConnectSwml({
      personalNumberE164: "+441632960111",
      callerIdE164: "+15125550100",
      unreachableUrl: "https://x/u",
    });

    const verbs = doc.sections.main.map((instruction) => Object.keys(instruction)[0]);
    expect(verbs).toEqual(["answer", "connect"]);
  });
});

describe("notice documents", () => {
  it("builds the senior-unavailable and loop-call notices", () => {
    expect(buildSeniorUnavailableSwml().sections.main).toEqual([
      { answer: {} },
      { play: { url: `say:${SENIOR_UNAVAILABLE_NOTICE}` } },
      { hangup: {} },
    ]);
    expect(buildLoopCallSwml().sections.main).toEqual([
      { answer: {} },
      { play: { url: `say:${LOOP_CALL_NOTICE}` } },
      { hangup: {} },
    ]);
    expect(SENIOR_UNAVAILABLE_NOTICE).toBe(
      "The person you are calling is not available right now. Please try again later.",
    );
    expect(LOOP_CALL_NOTICE).toBe("This number cannot be called from the phone it connects to.");
  });
});

describe("buildUnknownCallerScreeningSwml", () => {
  const postPromptUrl = "https://mabel.example.com/api/telephony/report?token=abc";
  const connectCallUrl = "https://mabel.example.com/api/telephony/swaig?token=abc&senior=s1";

  interface ScreenerFunction {
    function: string;
    web_hook_url?: string;
    parameters?: { required: string[]; properties: Record<string, { type: string }> };
    data_map?: { output: unknown };
  }
  interface ScreenerAi {
    prompt: unknown;
    post_prompt_url: string;
    params: Record<string, unknown>;
    SWAIG: { functions: ScreenerFunction[] };
  }

  const getAi = (): ScreenerAi => {
    const doc = buildUnknownCallerScreeningSwml({ postPromptUrl, connectCallUrl });
    return doc.sections.main.find((instruction) => "ai" in instruction)?.ai as unknown as ScreenerAi;
  };
  const getFn = (name: string) => getAi().SWAIG.functions.find((f) => f.function === name)!;

  it("answers, hands off to the AI screener, then hangs up (Req 3.1, 3.5)", () => {
    const doc = buildUnknownCallerScreeningSwml({ postPromptUrl, connectCallUrl });

    expect(doc.version).toBe(SWML_VERSION);
    expect(doc.sections.main.map((i) => Object.keys(i)[0])).toEqual(["answer", "ai", "hangup"]);
    const ai = getAi();
    expect(ai.prompt).toEqual({ text: SCREENING_PROMPT_TEXT });
    expect(ai.post_prompt_url).toBe(postPromptUrl);
    expect(ai.params).toEqual({
      static_greeting: "This line is protected by the Operator. Who's calling, and what's it about?",
      inactivity_timeout: 60000,
      attention_timeout: 20000,
    });
  });

  it("declares a post_prompt with the summary fields and keeps post_prompt_url", () => {
    const ai = getAi() as ScreenerAi & { post_prompt?: { text: string } };
    expect(ai.post_prompt_url).toBe(postPromptUrl);
    expect(ai.post_prompt).toEqual({ text: SCREENING_POST_PROMPT_TEXT, temperature: 0 });
    const text = ai.post_prompt!.text;
    for (const key of ["caller_name", "purpose", "message", "outcome"]) expect(text).toContain(key);
    for (const outcome of ["connected", "message", "spam", "fraud"]) expect(text).toContain(outcome);
    expect(text).toContain("only what was said in the transcript");
  });

  it("speaks the exact Screener_Greeting (Req 3.1)", () => {
    expect(getAi().params.static_greeting).toBe(
      "This line is protected by the Operator. Who's calling, and what's it about?",
    );
  });

  it("declares connect_call with token and senior in its URL and required string params (Req 4.1, 17.1)", () => {
    const connect = getFn("connect_call");
    expect(connect.web_hook_url).toBe(connectCallUrl);
    const url = new URL(connect.web_hook_url!);
    expect(url.searchParams.get("token")).toBe("abc");
    expect(url.searchParams.get("senior")).toBe("s1");
    expect(connect.parameters?.required).toEqual(["caller_name", "purpose"]);
    expect(connect.parameters?.properties.caller_name.type).toBe("string");
    expect(connect.parameters?.properties.purpose.type).toBe("string");
  });

  it("declares end_call with no webhook and a hangup action (Req 3.3, 3.4)", () => {
    const end = getFn("end_call");
    expect(end.web_hook_url).toBeUndefined();
    expect(end.data_map?.output).toEqual({ response: "Goodbye.", action: [{ hangup: true }] });
  });

  it("prompt covers the Req 3.2-3.4 rules", () => {
    expect(SCREENING_PROMPT_TEXT).toContain("connect_call");
    expect(SCREENING_PROMPT_TEXT).toContain("end_call");
    expect(SCREENING_PROMPT_TEXT).toContain("never call connect_call");
    expect(SCREENING_PROMPT_TEXT).toContain("gift cards");
    expect(SCREENING_PROMPT_TEXT).toContain("Never say whether the person being called is home");
    expect(SCREENING_PROMPT_TEXT).toContain("one or two short sentences");
  });
});

describe("buildForwardingInactiveSwml", () => {
  it("answers, plays the notice, and hangs up (Req 6.3)", () => {
    const doc = buildForwardingInactiveSwml();

    expect(doc).toEqual({
      version: SWML_VERSION,
      sections: {
        main: [
          { answer: {} },
          { play: { url: "say:This number is not accepting calls right now." } },
          { hangup: {} },
        ],
      },
    });
  });

  it("takes no inputs and never connects or screens the caller", () => {
    const verbs = buildForwardingInactiveSwml().sections.main.map(
      (instruction) => Object.keys(instruction)[0],
    );

    expect(verbs).toEqual(["answer", "play", "hangup"]);
    expect(verbs).not.toContain("connect");
    expect(verbs).not.toContain("ai");
  });
});

// Task 4.4 builders. Validates: Requirements 4.1, 4.2, 5.1, 6.1-6.6, 6.8, 10.2, 11.2-11.4

describe("buildSidecarInstruction", () => {
  const instruction = buildSidecarInstruction({
    hints: ["Operator", "Maria"],
    webHookUrl: "https://mabel.example.com/api/telephony/swaig?token=abc",
    summaryPromptText: "Summarize.",
    callbackUrl: CALLBACK_URL,
  });
  const sidecar = instruction.ai_sidecar as Record<string, unknown> & { SWAIG: { functions: { function: string }[]; defaults: { web_hook_url: string } } };

  it("pins the model to gpt-4.1-mini and always passes the callback url", () => {
    expect(sidecar.model).toBe("gpt-4.1-mini");
    expect(sidecar.url).toBe(CALLBACK_URL);
  });

  it("configures lang, both directions, customer_role, idle timeout, summary and hints", () => {
    expect(sidecar.lang).toBe("en-US");
    expect(sidecar.direction).toEqual(["remote-caller", "local-caller"]);
    expect(sidecar.customer_role).toBe("remote-caller");
    expect(sidecar.params).toEqual({
      idle_timeout_ms: 700,
      ai_summary: true,
      ai_summary_prompt: "Summarize.",
    });
    expect(sidecar.hints).toEqual(["Operator", "Maria"]);
  });

  it("declares warn_senior params scheme, why, advice (enum), risk_score and senior_going_along", () => {
    const warn = sidecar.SWAIG.functions.find((f) => f.function === "warn_senior") as unknown as {
      parameters: {
        properties: Record<string, { type: string; enum?: string[] }>;
        required: string[];
      };
    };
    expect(Object.keys(warn.parameters.properties)).toEqual([
      "scheme",
      "why",
      "advice",
      "risk_score",
      "senior_going_along",
    ]);
    expect(warn.parameters.properties.advice.enum).toEqual([
      "hang_up_call_known_number",
      "dont_share",
      "dont_pay",
      "call_back_later",
    ]);
    expect(warn.parameters.properties.senior_going_along.type).toBe("boolean");
    expect(warn.parameters.properties.risk_score.type).toBe("integer");
    expect(warn.parameters.required).toEqual(["scheme", "why", "advice", "risk_score", "senior_going_along"]);
    expect(warn.parameters.properties).not.toHaveProperty("warning");
    expect(warn.parameters.properties).not.toHaveProperty("reason");
  });
  it("declares the three tools, never sidecar_skip, and carries the webhook URL", () => {
    const names = sidecar.SWAIG.functions.map((f) => f.function);
    expect(names).toEqual(["warn_senior", "reply_to_senior", "add_family"]);
    expect(sidecar.SWAIG.defaults.web_hook_url).toContain("token=abc");
    expect(JSON.stringify(instruction)).not.toContain("live_transcribe");
  });
});

describe("buildConnectTransferSwml", () => {
  it("returns a transfer action running ai_sidecar then join_conference on hold", () => {
    const sidecar = buildSidecarInstruction({ hints: [], webHookUrl: "https://x/y", summaryPromptText: "s", callbackUrl: CALLBACK_URL });
    const res = buildConnectTransferSwml({ conferenceName: "op-1", sidecar, holdUrl: "https://x/hold.mp3" });
    expect(res.action).toHaveLength(1);
    expect(res.action[0].transfer).toBe(true);
    const main = res.action[0].SWML.sections.main;
    expect(Object.keys(main[0])).toEqual(["ai_sidecar"]);
    expect(main[1]).toEqual({
      join_conference: {
        name: "op-1",
        start_on_enter: false,
        wait_url: "https://x/hold.mp3",
        status_callback: STATUS_CALLBACK,
        status_callback_event: "join leave end",
      },
    });
  });
});

describe("buildSeniorDialSwml / buildFamilyDialSwml", () => {
  it("senior leg plays the notice then joins with start_on_enter and end_on_exit", () => {
    expect(buildSeniorDialSwml("op-1").sections.main).toEqual([
      { play: { url: "say:Operator here. Connecting a screened call." } },
      {
        join_conference: {
          name: "op-1",
          start_on_enter: true,
          end_on_exit: true,
          status_callback: STATUS_CALLBACK,
          status_callback_event: "join leave end",
        },
      },
    ]);
  });

  it("family leg plays the intro then joins with start_on_enter", () => {
    expect(buildFamilyDialSwml("op-1", "Hi").sections.main).toEqual([
      { play: { url: "say:Hi" } },
      {
        join_conference: {
          name: "op-1",
          start_on_enter: true,
          status_callback: STATUS_CALLBACK,
          status_callback_event: "join leave end",
        },
      },
    ]);
  });
});

describe("buildAlertCallSwml", () => {
  it("prompts for one digit with a 10 second timeout and transfers on 1", () => {
    const doc = buildAlertCallSwml({
      seniorName: "Rose",
      redFlagSentence: "The caller asked for gift cards",
      alertJoinUrl: "https://x/alert-join?session=s&token=t",
    });
    expect(doc.sections.main).toEqual([
      {
        prompt: {
          play:
            "say:This is the Operator. Rose is on a call that sounds like a scam: " +
            "The caller asked for gift cards. Press 1 to join the call now.",
          max_digits: 1,
          digit_timeout: 10,
        },
      },
      {
        switch: {
          variable: "prompt_value",
          case: { "1": [{ transfer: { dest: "https://x/alert-join?session=s&token=t" } }] },
          default: [{ hangup: {} }],
        },
      },
    ]);
  });
});

describe("join_conference status callbacks", () => {
  /** Collects every `join_conference` object anywhere in a JSON value. */
  const collectJoins = (value: unknown, into: Record<string, unknown>[] = []) => {
    if (Array.isArray(value)) value.forEach((item) => collectJoins(item, into));
    else if (value && typeof value === "object")
      for (const [key, child] of Object.entries(value)) {
        if (key === "join_conference") into.push(child as Record<string, unknown>);
        collectJoins(child, into);
      }
    return into;
  };

  it("every join_conference in every builder output sets status_callback and status_callback_event", () => {
    const sidecar = buildSidecarInstruction({
      hints: [],
      webHookUrl: "https://x/y",
      summaryPromptText: "s",
      callbackUrl: CALLBACK_URL,
    });
    const outputs = [
      buildConnectTransferSwml({ conferenceName: "op-1", sidecar }),
      buildSeniorDialSwml("op-1"),
      buildFamilyDialSwml("op-1", "Hi"),
      buildAlertCallSwml({ seniorName: "R", redFlagSentence: "x", alertJoinUrl: "https://x/a" }),
      buildKnownContactConnectSwml({
        personalNumberE164: "+15125550123",
        callerIdE164: "+15125550100",
        unreachableUrl: "https://x/u",
      }),
      buildForwardingInactiveSwml(),
      buildUnknownCallerScreeningSwml({ postPromptUrl: "https://x/r", connectCallUrl: "https://x/c" }),
    ];
    const joins = outputs.flatMap((doc) => collectJoins(doc));
    expect(joins).toHaveLength(3);
    for (const join of joins) {
      expect(join.status_callback).toBe(STATUS_CALLBACK);
      expect(join.status_callback_event).toBe("join leave end");
    }
  });
});

describe("test message builders", () => {
  const verbsOf = (doc: ReturnType<typeof buildTestCallSwml>) =>
    doc.sections.main.map((instruction) => Object.keys(instruction)[0]);

  it("buildTestCallSwml answers, speaks a test message and hangs up", () => {
    const doc = buildTestCallSwml();
    expect(doc.version).toBe(SWML_VERSION);
    expect(verbsOf(doc)).toEqual(["answer", "play", "hangup"]);
    expect(JSON.stringify(doc)).toContain("test call");
  });

  it("TEST_CALL_MESSAGE says calls are screened, not forwarded", () => {
    expect(TEST_CALL_MESSAGE).toContain("screened");
    expect(TEST_CALL_MESSAGE.toLowerCase()).not.toContain("forwarded");
  });

  it("buildTestAlertSwml never offers to join a call or collects a digit", () => {
    const doc = buildTestAlertSwml();
    expect(verbsOf(doc)).toEqual(["answer", "play", "hangup"]);
    const text = JSON.stringify(doc);
    expect(text).toContain("test alert");
    expect(text).not.toMatch(/press 1|join_conference|transfer|prompt/i);
    expect(text).not.toMatch(/join the call/i);
  });
});
