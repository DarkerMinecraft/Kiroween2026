import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { countWords } from "@/lib/word-count";

// Tests for `/api/telephony/swaig` `connect_call` (task 6.2). SignalWire REST and
// Prisma are mocked; the SWML builders and claim helpers run for real.
//
// Validates: Requirements 4.1-4.6, 5.1, 5.2, 5.8, 13.1, 13.5, 13.6, 14.2

const SECRET = "swaig-secret";
const CALL_ID = "call-inbound-1";
const SENIOR_ID = "senior-1";

const sessionFindUnique = vi.fn();
const sessionCreate = vi.fn();
const sessionUpdate = vi.fn();
const sessionUpdateMany = vi.fn();
const seniorFindUnique = vi.fn();
const dialCall = vi.fn();
const endCall = vi.fn();
const playWhisper = vi.fn();
const sessionFindFirst = vi.fn();
const ledgerCreate = vi.fn();
const ledgerFindUnique = vi.fn();
const ledgerFindMany = vi.fn();
const ledgerUpdate = vi.fn();
const ledgerDeleteMany = vi.fn();
const flaggedCreate = vi.fn();
const flaggedFindFirst = vi.fn();
const flaggedUpdate = vi.fn();
const contactFindFirst = vi.fn();
const contactFindMany = vi.fn();

const careLinkFindMany = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    callSession: {
      findFirst: (...a: unknown[]) => sessionFindFirst(...a),
      findUnique: (...a: unknown[]) => sessionFindUnique(...a),
      create: (...a: unknown[]) => sessionCreate(...a),
      update: (...a: unknown[]) => sessionUpdate(...a),
      updateMany: (...a: unknown[]) => sessionUpdateMany(...a),
    },
    seniorProfile: { findUnique: (...a: unknown[]) => seniorFindUnique(...a) },
    processedToolCall: {
      create: (...a: unknown[]) => ledgerCreate(...a),
      findUnique: (...a: unknown[]) => ledgerFindUnique(...a),
      findMany: (...a: unknown[]) => ledgerFindMany(...a),
      update: (...a: unknown[]) => ledgerUpdate(...a),
      deleteMany: (...a: unknown[]) => ledgerDeleteMany(...a),
    },
    flaggedEvent: {
      create: (...a: unknown[]) => flaggedCreate(...a),
      findFirst: (...a: unknown[]) => flaggedFindFirst(...a),
      update: (...a: unknown[]) => flaggedUpdate(...a),
    },
    // The real `loadEscalationTarget` runs: `contactFindFirst` is the
    // Primary_Family_Contact lookup, `careLinkFindMany` the Caregiver fallback.
    careLink: { findMany: (...a: unknown[]) => careLinkFindMany(...a) },
    knownContact: {
      findFirst: (...a: unknown[]) => contactFindFirst(...a),
      findMany: (...a: unknown[]) => contactFindMany(...a),
    },
  },
}));

vi.mock("@/lib/signalwire", () => ({
  dialCall: (...a: unknown[]) => dialCall(...a),
  endCall: (...a: unknown[]) => endCall(...a),
  playWhisper: (...a: unknown[]) => playWhisper(...a),
}));

// `after()` only works inside a request scope; collect the callbacks and run them on demand.
const afterCallbacks: Array<() => unknown> = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (callback: () => unknown) => {
    afterCallbacks.push(callback);
  },
}));
const runAfter = async () => {
  while (afterCallbacks.length > 0) await afterCallbacks.shift()?.();
};

let POST: typeof import("./route").POST;
let whisperTimers: typeof import("@/lib/listener-tools").whisperTimers;

const activeSenior = (overrides: Record<string, unknown> = {}) => ({
  id: SENIOR_ID,
  protectionNumber: { e164Number: "+15125550000", personalNumber: "+15125559999" },
  consent: { withdrawn: false },
  subscription: { state: "active" },
  partnerMembership: null,
  knownContacts: [{ displayName: "Maria" }, { displayName: null }],
  ...overrides,
});

const buildRequest = (
  body: unknown,
  { token = SECRET, senior = SENIOR_ID }: { token?: string | null; senior?: string | null } = {},
) => {
  const url = new URL("https://mabel.example.com/api/telephony/swaig");
  if (token !== null) url.searchParams.set("token", token);
  if (senior !== null) url.searchParams.set("senior", senior);
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};

const connectBody = (extra: Record<string, unknown> = {}) => ({
  function: "connect_call",
  argument: { parsed: [{ caller_name: "Test Caller", purpose: "test purpose" }] },
  call_id: CALL_ID,
  ...extra,
});

beforeEach(async () => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("TRIAL_FORWARDING", "false");
  for (const fn of [
    sessionFindUnique,
    sessionCreate,
    sessionUpdate,
    sessionUpdateMany,
    seniorFindUnique,
    dialCall,
    endCall,
    playWhisper,
    sessionFindFirst,
    ledgerCreate,
    ledgerFindUnique,
    ledgerFindMany,
    ledgerUpdate,
    ledgerDeleteMany,
    flaggedCreate,
    flaggedFindFirst,
    flaggedUpdate,
    contactFindFirst,
    contactFindMany,
    careLinkFindMany,
  ])
    fn.mockReset();
  careLinkFindMany.mockResolvedValue([]);
  afterCallbacks.length = 0;
  playWhisper.mockResolvedValue(undefined);
  ledgerCreate.mockResolvedValue({});
  ledgerFindMany.mockResolvedValue([]);
  ledgerUpdate.mockResolvedValue({});
  ledgerDeleteMany.mockResolvedValue({ count: 1 });
  flaggedCreate.mockResolvedValue({});
  flaggedFindFirst.mockResolvedValue(null);
  flaggedUpdate.mockResolvedValue({});
  contactFindFirst.mockResolvedValue(null);
  contactFindMany.mockResolvedValue([]);
  sessionFindFirst.mockResolvedValue(null);
  sessionFindUnique.mockResolvedValue(null);
  sessionCreate.mockResolvedValue({});
  sessionUpdate.mockResolvedValue({});
  sessionUpdateMany.mockResolvedValue({ count: 1 });
  seniorFindUnique.mockResolvedValue(activeSenior());
  dialCall.mockResolvedValue({ callId: "senior-leg-1" });
  endCall.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ POST } = await import("./route"));
  ({ whisperTimers } = await import("@/lib/listener-tools"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/telephony/swaig", () => {
  it("returns 401 for a missing or wrong token and does nothing", async () => {
    for (const token of [null, "wrong"]) {
      const res = await POST(buildRequest(connectBody(), { token }));
      expect(res.status).toBe(401);
    }
    expect(sessionCreate).not.toHaveBeenCalled();
    expect(dialCall).not.toHaveBeenCalled();
  });

  it("returns 400 for a body that is not a JSON object with a function name", async () => {
    expect((await POST(buildRequest("not json"))).status).toBe(400);
    expect((await POST(buildRequest([1]))).status).toBe(400);
    expect((await POST(buildRequest({ argument: {} }))).status).toBe(400);
  });

  it("returns 400 for connect_call with neither call_id nor channel_data.call_id", async () => {
    const res = await POST(buildRequest({ function: "connect_call" }));
    expect(res.status).toBe(400);
    expect(sessionCreate).not.toHaveBeenCalled();
  });

  it("falls back to channel_data.call_id when top-level call_id is missing", async () => {
    const res = await POST(
      buildRequest({ function: "connect_call", channel_data: { call_id: CALL_ID } }),
    );
    expect(res.status).toBe(200);
    expect(sessionCreate.mock.calls[0][0].data.inboundCallId).toBe(CALL_ID);
  });

  it("replies with an empty SWAIG response for any other function name", async () => {
    const res = await POST(buildRequest({ function: "sidecar_skip", call_id: CALL_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect(sessionCreate).not.toHaveBeenCalled();
    expect(dialCall).not.toHaveBeenCalled();
  });

  describe("connect_call", () => {
    it("creates the Call_Session from the top-level call_id and returns the transfer SWML", async () => {
      const res = await POST(buildRequest(connectBody()));
      const json = await res.json();

      expect(sessionCreate).toHaveBeenCalledTimes(1);
      const data = sessionCreate.mock.calls[0][0].data;
      expect(data.inboundCallId).toBe(CALL_ID);
      expect(data.seniorId).toBe(SENIOR_ID);
      expect(data.conferenceName).toBe(`op-${data.id}`);

      expect(json.action).toHaveLength(1);
      expect(json.action[0].transfer).toBe(true);
      const main = json.action[0].SWML.sections.main;
      expect(Object.keys(main[0])).toEqual(["ai_sidecar"]);
      expect(main[1].join_conference).toMatchObject({
        name: data.conferenceName,
        start_on_enter: false,
        status_callback_event: "join leave end",
      });

      const sidecar = main[0].ai_sidecar;
      expect(sidecar.model).toBe("gpt-4.1-mini");
      expect(sidecar.hints).toEqual(["Operator", "Maria"]);
      const callback = new URL(sidecar.url);
      expect(callback.pathname).toBe("/api/telephony/sidecar");
      expect(callback.searchParams.get("token")).toBe(SECRET);
      expect(new URL(sidecar.SWAIG.defaults.web_hook_url).searchParams.get("token")).toBe(SECRET);
    });

    it("dials the Personal_Number with a 30 second timeout and stores the returned leg id", async () => {
      await POST(buildRequest(connectBody()));

      expect(dialCall).toHaveBeenCalledTimes(1);
      const params = dialCall.mock.calls[0][0];
      const conferenceName = sessionCreate.mock.calls[0][0].data.conferenceName;
      expect(params.from).toBe("+15125550000");
      expect(params.to).toBe("+15125559999");
      expect(params.timeoutSeconds).toBe(30);
      expect(params.swml.sections.main[1].join_conference).toMatchObject({
        name: conferenceName,
        start_on_enter: true,
        end_on_exit: true,
      });
      expect(new URL(params.statusUrl).searchParams.get("token")).toBe(SECRET);

      const sessionId = sessionCreate.mock.calls[0][0].data.id;
      expect(sessionUpdate).toHaveBeenCalledWith({
        where: { id: sessionId },
        data: { seniorLegId: "senior-leg-1" },
      });
    });

    it("ignores any Senior id in the AI-supplied arguments", async () => {
      await POST(
        buildRequest(
          connectBody({ argument: { parsed: [{ senior: "evil", seniorId: "evil", to: "+19995550000" }] } }),
        ),
      );

      expect(seniorFindUnique.mock.calls[0][0].where).toEqual({ id: SENIOR_ID });
      expect(sessionCreate.mock.calls[0][0].data.seniorId).toBe(SENIOR_ID);
      expect(dialCall.mock.calls[0][0].to).toBe("+15125559999");
    });

    it("ends the call and creates no Conference when the gate is inactive", async () => {
      seniorFindUnique.mockResolvedValue(activeSenior({ subscription: { state: "canceled" } }));

      const res = await POST(buildRequest(connectBody()));
      const json = await res.json();

      expect(json.action).toEqual([{ hangup: true }]);
      expect(sessionCreate).not.toHaveBeenCalled();
      expect(dialCall).not.toHaveBeenCalled();
    });

    it("ends the call when consent is withdrawn", async () => {
      seniorFindUnique.mockResolvedValue(activeSenior({ consent: { withdrawn: true } }));

      const json = await (await POST(buildRequest(connectBody()))).json();

      expect(json.action).toEqual([{ hangup: true }]);
      expect(sessionCreate).not.toHaveBeenCalled();
    });

    it("ends the Caller's call and claims senior_no_answer when the dial fails", async () => {
      dialCall.mockRejectedValue(new Error("dial down"));

      const json = await (await POST(buildRequest(connectBody()))).json();

      expect(endCall).toHaveBeenCalledWith(CALL_ID);
      expect(sessionUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: sessionCreate.mock.calls[0][0].data.id, outcome: null },
          data: expect.objectContaining({ outcome: "senior_no_answer" }),
        }),
      );
      expect(json.action).toEqual([{ hangup: true }]);
      expect(sessionUpdate).not.toHaveBeenCalled();
    });

    it("does not dial again for a repeated delivery of the same call", async () => {
      sessionFindUnique.mockResolvedValue({ id: "existing" });

      const json = await (await POST(buildRequest(connectBody()))).json();

      expect(json).toEqual({});
      expect(sessionCreate).not.toHaveBeenCalled();
      expect(dialCall).not.toHaveBeenCalled();
    });

    it("treats a unique-constraint race on the call id as a duplicate", async () => {
      sessionCreate.mockRejectedValue({ code: "P2002" });

      const json = await (await POST(buildRequest(connectBody()))).json();

      expect(json).toEqual({});
      expect(dialCall).not.toHaveBeenCalled();
    });

    it("ends the call on a database failure", async () => {
      seniorFindUnique.mockRejectedValue(new Error("db down"));

      const json = await (await POST(buildRequest(connectBody()))).json();

      expect(json.action).toEqual([{ hangup: true }]);
      expect(dialCall).not.toHaveBeenCalled();
    });
  });
});

// Listener tools (task 6.4). Validates: Requirements 8.1-8.13, 9.1-9.11, 10.1-10.9, 11.1, 11.5, 11.6, 13.3, 13.10, 19.1, 19.4

describe("Listener tools", () => {
  const SENIOR_LEG = "senior-leg-1";

  const session = (overrides: Record<string, unknown> = {}) => ({
    id: "session-1",
    conferenceName: "op-session-1",
    seniorLegId: SENIOR_LEG,
    seniorLegAnswered: true,
    lastWarnAt: null,
    lastReplyAt: null,
    whisperBusyUntil: null,
    senior: {
      id: SENIOR_ID,
      user: { name: "Rose" },
      protectionNumber: { e164Number: "+15125550000" },
    },
    ...overrides,
  });

  const toolBody = (fn: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    function: fn,
    argument: { parsed: [args] },
    call_id: CALL_ID,
    ...extra,
  });

  const claimCalls = (field: "lastWarnAt" | "lastReplyAt") =>
    sessionUpdateMany.mock.calls.filter(([arg]) => field in (arg as { data: object }).data);

  beforeEach(() => {
    sessionFindFirst.mockResolvedValue(session());
  });

  describe("warn_senior", () => {
    const warn = (args: Record<string, unknown> = {}) =>
      toolBody("warn_senior", {
        scheme: "The caller asked for gift cards",
        why: "Real agencies do not take gift cards",
        advice: "dont_pay",
        risk_score: 90,
        senior_going_along: false,
        ...args,
      });

    it("plays the whisper only to the stored Senior_Leg, then stores the FlaggedEvent and places the Alert_Call", async () => {
      contactFindFirst.mockResolvedValue({ e164Number: "+15125557777" });

      const json = await (await POST(buildRequest(warn()))).json();

      expect(json.response).toMatch(/played/i);
      expect(playWhisper).toHaveBeenCalledTimes(1);
      const whisper = playWhisper.mock.calls[0][0];
      expect(whisper.callId).toBe(SENIOR_LEG);
      expect(whisper.text).toBe(
        "Operator here. The caller asked for gift cards. Real agencies do not take gift cards. Don't pay or buy anything on this call.",
      );
      expect(claimCalls("lastWarnAt")).toHaveLength(1);

      // The FlaggedEvent and Alert_Call are deferred with after().
      expect(flaggedCreate).not.toHaveBeenCalled();
      await runAfter();
      expect(flaggedCreate).toHaveBeenCalledWith({
        data: {
          callSessionId: "session-1",
          redFlagSentence: "The caller asked for gift cards",
          riskScore: 90,
        },
      });
      expect(dialCall).toHaveBeenCalledTimes(1);
      const alert = dialCall.mock.calls[0][0];
      expect(alert.to).toBe("+15125557777");
      expect(alert.from).toBe("+15125550000");
      expect(JSON.stringify(alert.swml)).toContain("Rose is on a call that sounds like a scam");
      expect(new URL(alert.swml.sections.main[1].switch.case["1"][0].transfer.dest).searchParams.get("session")).toBe("session-1");
      expect(sessionUpdateMany).toHaveBeenCalledWith({
        where: { id: "session-1", alertCallPlaced: false },
        data: { alertCallPlaced: true },
      });
    });

    it("does not play, claim the cooldown or place the Alert_Call before the Senior answered, but still stores the FlaggedEvent", async () => {
      sessionFindFirst.mockResolvedValue(session({ seniorLegAnswered: false }));
      contactFindFirst.mockResolvedValue({ e164Number: "+15125557777" });

      const res = await POST(buildRequest(warn()));
      expect(res.status).toBe(200);
      expect((await res.json()).response).toMatch(/not answered/i);

      await runAfter();
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
      expect(dialCall).not.toHaveBeenCalled();
      expect(flaggedCreate).toHaveBeenCalledTimes(1);
      expect(flaggedCreate.mock.calls[0][0].data.redFlagSentence).toBe("The caller asked for gift cards");
    });

    it("skips the whisper and cooldown when the Senior_Leg id is missing, still storing the FlaggedEvent", async () => {
      sessionFindFirst.mockResolvedValue(session({ seniorLegId: null }));

      const json = await (await POST(buildRequest(warn()))).json();
      await runAfter();

      expect(json.response).toMatch(/not ready/i);
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
      expect(flaggedCreate).toHaveBeenCalledTimes(1);
    });

    it("plays nothing and stores nothing when the cooldown claim is lost", async () => {
      sessionUpdateMany.mockResolvedValue({ count: 0 });

      const json = await (await POST(buildRequest(warn()))).json();
      await runAfter();

      expect(json.response).toMatch(/skipped/i);
      expect(playWhisper).not.toHaveBeenCalled();
      expect(flaggedCreate).not.toHaveBeenCalled();
      expect(dialCall).not.toHaveBeenCalled();
    });

    it("rolls the cooldown back and stores nothing when the whisper fails", async () => {
      const previous = new Date("2026-01-01T00:00:00Z");
      sessionFindFirst.mockResolvedValue(session({ lastWarnAt: previous }));
      playWhisper.mockRejectedValue(new Error("play down"));

      const json = await (await POST(buildRequest(warn()))).json();
      await runAfter();

      expect(json.response).toMatch(/couldn't/i);
      const [claim, rollback] = claimCalls("lastWarnAt");
      expect(rollback[0].where.lastWarnAt).toEqual(claim[0].data.lastWarnAt);
      expect(rollback[0].data).toEqual({ lastWarnAt: previous });
      expect(flaggedCreate).not.toHaveBeenCalled();
      expect(dialCall).not.toHaveBeenCalled();
    });

    it("skips the Alert_Call without claiming the slot when there is no Primary_Family_Contact", async () => {
      contactFindFirst.mockResolvedValue(null);

      await POST(buildRequest(warn()));
      await runAfter();

      expect(flaggedCreate).toHaveBeenCalledTimes(1);
      expect(dialCall).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { alertCallPlaced: true } }),
      );
    });

    it("dials the Caregiver_Contact_Number when there is no Primary_Family_Contact", async () => {
      contactFindFirst.mockResolvedValue(null);
      careLinkFindMany.mockResolvedValue([
        {
          createdAt: new Date("2026-01-01T00:00:00Z"),
          caregiver: { contactNumbers: [{ e164Number: "+15125556666" }] },
        },
      ]);

      await POST(buildRequest(warn()));
      await runAfter();

      expect(dialCall).toHaveBeenCalledTimes(1);
      expect(dialCall.mock.calls[0][0].to).toBe("+15125556666");
      expect(dialCall.mock.calls[0][0].from).toBe("+15125550000");
    });

    it("places no second Alert_Call when the slot is already claimed", async () => {
      contactFindFirst.mockResolvedValue({ e164Number: "+15125557777" });
      sessionUpdateMany.mockImplementation(async (arg: { data: object }) => ({
        count: "alertCallPlaced" in arg.data ? 0 : 1,
      }));

      await POST(buildRequest(warn()));
      await runAfter();

      expect(dialCall).not.toHaveBeenCalled();
    });

    it("releases the Alert_Call claim when the alert dial fails", async () => {
      contactFindFirst.mockResolvedValue({ e164Number: "+15125557777" });
      dialCall.mockRejectedValue(new Error("dial down"));

      await POST(buildRequest(warn()));
      await runAfter();

      expect(sessionUpdateMany).toHaveBeenCalledWith({
        where: { id: "session-1", alertCallPlaced: true },
        data: { alertCallPlaced: false },
      });
    });

    it("uses the fallback sentence, the default advice and no score when both parts fail and the score is invalid", async () => {
      await POST(
        buildRequest(
          warn({ scheme: "word ".repeat(25), why: "Go ahead and pay them.", advice: "wire_it", risk_score: 150 }),
        ),
      );
      await runAfter();

      expect(playWhisper.mock.calls[0][0].text).toBe(
        "Operator here. Something about this call doesn't add up. Don't give any numbers, codes or account details.",
      );
      expect(flaggedCreate.mock.calls[0][0].data.riskScore).toBeNull();
      expect(flaggedCreate.mock.calls[0][0].data.redFlagSentence).toBe(
        "Something about this call doesn't add up.",
      );
    });

    it("keeps the usable part when the other part is dropped", async () => {
      await POST(buildRequest(warn({ scheme: "Send them the money now.", advice: "call_back_later" })));

      expect(playWhisper.mock.calls[0][0].text).toBe(
        "Operator here. Real agencies do not take gift cards. Say you'll call back, then hang up.",
      );
    });

    describe("going-along cooldown", () => {
      // The claim runs the real `claimWarnSeniorCooldown`; the mocked table decides by the
      // `lte` threshold the handler sent, mirroring the database.
      const FIRST = new Date(Date.now() - 4_500);
      const decideClaim = () =>
        sessionUpdateMany.mockImplementation(
          async (arg: { where: { OR?: Array<{ lastWarnAt?: { lte: Date } | null }> }; data: object }) => {
            const threshold = arg.where.OR?.find((c) => c.lastWarnAt && "lte" in c.lastWarnAt)?.lastWarnAt as
              | { lte: Date }
              | undefined;
            return { count: threshold && FIRST.getTime() <= threshold.lte.getTime() ? 1 : 0 };
          },
        );

      it("plays a second warning 4s+ after the first when the Senior is going along", async () => {
        sessionFindFirst.mockResolvedValue(session({ lastWarnAt: FIRST }));
        decideClaim();

        const json = await (await POST(buildRequest(warn({ senior_going_along: true })))).json();

        expect(json.response).toMatch(/played/i);
        expect(playWhisper).toHaveBeenCalledTimes(1);
      });

      it("skips the same second warning when the Senior is not going along", async () => {
        sessionFindFirst.mockResolvedValue(session({ lastWarnAt: FIRST }));
        decideClaim();

        const json = await (await POST(buildRequest(warn({ senior_going_along: false })))).json();

        expect(json.response).toMatch(/skipped/i);
        expect(playWhisper).not.toHaveBeenCalled();
      });

      it("sends the shorter gap only when going along is the boolean true", async () => {
        await POST(buildRequest(warn({ senior_going_along: true })));
        const gap = (index: number) => {
          const { where } = sessionUpdateMany.mock.calls[index][0];
          return where.OR[1].lastWarnAt.lte.getTime();
        };
        const goingAlongThreshold = gap(0);
        sessionUpdateMany.mockClear();
        ledgerCreate.mockResolvedValue({});
        await POST(buildRequest(warn({ senior_going_along: false, scheme: "A different scheme sentence" })));
        // Both claims used `now` close together, so the longer gap gives a clearly earlier threshold.
        expect(goingAlongThreshold - gap(0)).toBeGreaterThan(5_000);
      });
    });

    it("replays a duplicate delivery without playing or claiming again", async () => {
      ledgerCreate.mockRejectedValue({ code: "P2002" });
      ledgerFindUnique.mockResolvedValue({ responseJson: JSON.stringify({ response: "Warning played to the senior." }) });

      const json = await (await POST(buildRequest(warn()))).json();

      expect(json.response).toBe("Warning played to the senior.");
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
    });

    it("identifies the call by call_id, falls back to channel_data.call_id, and ignores an AI-supplied Senior id", async () => {
      await POST(buildRequest(warn({ senior: "evil", seniorId: "evil" })));
      expect(sessionFindFirst.mock.calls[0][0].where.OR).toContainEqual({ inboundCallId: CALL_ID });

      sessionFindFirst.mockClear();
      await POST(
        buildRequest({
          function: "warn_senior",
          argument: { parsed: [{ scheme: "x" }] },
          channel_data: { call_id: "fallback-call" },
        }),
      );
      expect(sessionFindFirst.mock.calls[0][0].where.OR).toContainEqual({ inboundCallId: "fallback-call" });
      expect(JSON.stringify(sessionFindFirst.mock.calls)).not.toContain("evil");
    });

    it("replies with an empty response and takes no action for an unknown call", async () => {
      sessionFindFirst.mockResolvedValue(null);

      const json = await (await POST(buildRequest(warn()))).json();

      expect(json).toEqual({});
      expect(playWhisper).not.toHaveBeenCalled();
      expect(flaggedCreate).not.toHaveBeenCalled();
    });
  });

  describe("reply_to_senior", () => {
    const replyTo = (message: unknown) => toolBody("reply_to_senior", { message });

    it("whispers an accepted message to the Senior_Leg and claims the reply cooldown", async () => {
      await POST(buildRequest(replyTo("Ask them for a number you can call back.")));

      expect(playWhisper).toHaveBeenCalledWith(
        expect.objectContaining({ callId: SENIOR_LEG, text: "Ask them for a number you can call back." }),
      );
      expect(claimCalls("lastReplyAt")).toHaveLength(1);
      expect(claimCalls("lastWarnAt")).toHaveLength(0);
    });

    it("plays the Safe_Default when the Safety_Filter rejects the message", async () => {
      await POST(buildRequest(replyTo("Go ahead and send the money.")));

      expect(playWhisper.mock.calls[0][0].text).toBe("Say you'll call back, then hang up.");
    });

    it("does not play or claim the cooldown before the Senior answered", async () => {
      sessionFindFirst.mockResolvedValue(session({ seniorLegAnswered: false }));

      const res = await POST(buildRequest(replyTo("Hello")));

      expect(res.status).toBe(200);
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
    });

    it("skips when the cooldown claim is lost", async () => {
      sessionUpdateMany.mockResolvedValue({ count: 0 });

      const json = await (await POST(buildRequest(replyTo("Hello")))).json();

      expect(json.response).toMatch(/skipped/i);
      expect(playWhisper).not.toHaveBeenCalled();
    });

    it("rolls the reply cooldown back and reports the failure when the whisper fails", async () => {
      playWhisper.mockRejectedValue(new Error("play down"));

      const json = await (await POST(buildRequest(replyTo("Hello")))).json();

      expect(json.response).toMatch(/couldn't/i);
      const [claim, rollback] = claimCalls("lastReplyAt");
      expect(rollback[0].where.lastReplyAt).toEqual(claim[0].data.lastReplyAt);
      expect(rollback[0].data).toEqual({ lastReplyAt: null });
    });

    it("reports a hung whisper within the time budget", async () => {
      vi.useFakeTimers();
      try {
        playWhisper.mockReturnValue(new Promise(() => {}));
        const pending = POST(buildRequest(replyTo("Hello")));
        await vi.advanceTimersByTimeAsync(2_500);
        const json = await (await pending).json();
        expect(json.response).toMatch(/couldn't/i);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("whisper overlap protection", () => {
    const NOW = new Date("2026-06-01T12:00:00.000Z");
    const WARNING_TEXT =
      "Operator here. The caller asked for gift cards. Real agencies do not take gift cards. Don't pay or buy anything on this call.";
    const warn = (args: Record<string, unknown> = {}) =>
      toolBody("warn_senior", {
        scheme: "The caller asked for gift cards",
        why: "Real agencies do not take gift cards",
        advice: "dont_pay",
        risk_score: 90,
        senior_going_along: false,
        ...args,
      });
    const busyFor = (ms: number) => session({ whisperBusyUntil: new Date(NOW.getTime() + ms) });
    const busyWrites = () => sessionUpdateMany.mock.calls.filter(([arg]) => "whisperBusyUntil" in (arg as { data: object }).data);
    let sleep: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      sleep = vi.spyOn(whisperTimers, "sleep").mockResolvedValue(undefined);
    });
    afterEach(() => vi.useRealTimers());

    it("plays as before when the line is free and sets whisperBusyUntil from the word count", async () => {
      const json = await (await POST(buildRequest(warn()))).json();

      expect(json.response).toMatch(/played/i);
      expect(playWhisper.mock.calls[0][0].text).toBe(WARNING_TEXT);
      const expectedMs = (countWords(WARNING_TEXT) / 2.5) * 1_000 + 1_000;
      expect(busyWrites()).toHaveLength(1);
      const arg = busyWrites()[0][0] as { where: Record<string, unknown>; data: { whisperBusyUntil: Date } };
      expect(arg.data.whisperBusyUntil).toEqual(new Date(NOW.getTime() + expectedMs));
      // Conditional write: only ever moves the value later.
      expect(arg.where).toEqual({
        id: "session-1",
        OR: [{ whisperBusyUntil: null }, { whisperBusyUntil: { lt: arg.data.whisperBusyUntil } }],
      });
      expect(sleep).not.toHaveBeenCalled();
    });

    it("sets whisperBusyUntil after a reply too", async () => {
      await POST(buildRequest(toolBody("reply_to_senior", { message: "Ask them for a number you can call back." })));

      const arg = busyWrites()[0][0] as { data: { whisperBusyUntil: Date } };
      expect(arg.data.whisperBusyUntil).toEqual(new Date(NOW.getTime() + (countWords("Ask them for a number you can call back.") / 2.5) * 1_000 + 1_000));
    });

    it("does not set whisperBusyUntil when the whisper fails", async () => {
      playWhisper.mockRejectedValue(new Error("play down"));

      await POST(buildRequest(warn()));

      expect(busyWrites()).toHaveLength(0);
    });

    it("skips a normal warning while busy: no cooldown claim, no play, FlaggedEvent still stored", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(5_000));

      const json = await (await POST(buildRequest(warn()))).json();
      await runAfter();

      expect(json.response).toMatch(/still playing/i);
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
      expect(flaggedCreate).toHaveBeenCalledTimes(1);
      expect(dialCall).not.toHaveBeenCalled();
    });

    it("skips reply_to_senior while busy without claiming its cooldown", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(5_000));

      const json = await (await POST(buildRequest(toolBody("reply_to_senior", { message: "Hello" })))).json();

      expect(json.response).toMatch(/still playing/i);
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
    });

    it("treats a busyUntil in the past as free", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(-1));

      await POST(buildRequest(warn()));

      expect(playWhisper).toHaveBeenCalledTimes(1);
    });

    it("waits for busyUntil inside after() and then plays a going-along warning with the 4s gap", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(9_000));
      sessionFindUnique.mockResolvedValue({
        seniorLegId: SENIOR_LEG,
        seniorLegAnswered: true,
        endedAt: null,
        lastWarnAt: null,
        whisperBusyUntil: null,
      });

      const json = await (await POST(buildRequest(warn({ senior_going_along: true })))).json();

      // The SWAIG reply returns at once; nothing has played yet.
      expect(json.response).toMatch(/as soon as/i);
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();

      await runAfter();

      expect(sleep).toHaveBeenCalledWith(9_000);
      expect(playWhisper).toHaveBeenCalledTimes(1);
      expect(playWhisper.mock.calls[0][0].callId).toBe(SENIOR_LEG);
      const claim = claimCalls("lastWarnAt")[0][0] as { where: { OR: Array<{ lastWarnAt?: { lte: Date } | null }> } };
      expect(claim.where.OR[1].lastWarnAt).toEqual({ lte: new Date(NOW.getTime() - 4_000) });
      expect(busyWrites()).toHaveLength(1);
      expect(flaggedCreate).toHaveBeenCalledTimes(1);
    });

    it("waits when busyUntil is exactly 15s away", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(15_000));
      sessionFindUnique.mockResolvedValue({
        seniorLegId: SENIOR_LEG,
        seniorLegAnswered: true,
        endedAt: null,
        lastWarnAt: null,
        whisperBusyUntil: null,
      });

      await POST(buildRequest(warn({ senior_going_along: true })));
      await runAfter();

      expect(sleep).toHaveBeenCalledWith(15_000);
      expect(playWhisper).toHaveBeenCalledTimes(1);
    });

    it("skips a going-along warning when busyUntil is more than 15s away", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(15_001));

      const json = await (await POST(buildRequest(warn({ senior_going_along: true })))).json();
      await runAfter();

      expect(json.response).toMatch(/still playing/i);
      expect(sleep).not.toHaveBeenCalled();
      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
      expect(flaggedCreate).toHaveBeenCalledTimes(1);
    });

    it("does not play a waiting warning when the session ended or the Senior leg is gone", async () => {
      for (const fresh of [
        { endedAt: new Date(NOW.getTime() + 1_000), seniorLegId: SENIOR_LEG },
        { endedAt: null, seniorLegId: null },
      ]) {
        sessionFindFirst.mockResolvedValue(busyFor(3_000));
        sessionFindUnique.mockResolvedValue({
          seniorLegAnswered: true,
          lastWarnAt: null,
          whisperBusyUntil: null,
          ...fresh,
        });
        ledgerCreate.mockResolvedValue({});

        await POST(buildRequest(warn({ senior_going_along: true, scheme: `Scheme ${fresh.seniorLegId}` })));
        await runAfter();
      }

      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
    });

    it("does not play a waiting warning when another whisper started meanwhile", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(3_000));
      sessionFindUnique.mockResolvedValue({
        seniorLegId: SENIOR_LEG,
        seniorLegAnswered: true,
        endedAt: null,
        lastWarnAt: null,
        whisperBusyUntil: new Date(NOW.getTime() + 8_000),
      });

      await POST(buildRequest(warn({ senior_going_along: true })));
      await runAfter();

      expect(playWhisper).not.toHaveBeenCalled();
      expect(sessionUpdateMany).not.toHaveBeenCalled();
    });

    it("does not set busy time or place the Alert_Call when the waiting warning loses the cooldown claim", async () => {
      sessionFindFirst.mockResolvedValue(busyFor(3_000));
      sessionFindUnique.mockResolvedValue({
        seniorLegId: SENIOR_LEG,
        seniorLegAnswered: true,
        endedAt: null,
        lastWarnAt: NOW,
        whisperBusyUntil: null,
      });
      sessionUpdateMany.mockResolvedValue({ count: 0 });
      contactFindFirst.mockResolvedValue({ e164Number: "+15125557777" });

      await POST(buildRequest(warn({ senior_going_along: true })));
      await runAfter();

      expect(playWhisper).not.toHaveBeenCalled();
      expect(dialCall).not.toHaveBeenCalled();
      expect(flaggedCreate).toHaveBeenCalledTimes(1);
    });
  });

  describe("add_family", () => {
    const addFamily = (name: unknown) => toolBody("add_family", { name });
    const maria = { e164Number: "+15125558888", displayName: "Maria" };

    it("dials the stored number, stores the leg id and whispers 'Calling <name> now.'", async () => {
      contactFindMany.mockResolvedValue([maria]);
      dialCall.mockResolvedValue({ callId: "family-leg-1" });

      const json = await (await POST(buildRequest(addFamily("maria")))).json();

      const dial = dialCall.mock.calls[0][0];
      expect(dial.to).toBe("+15125558888");
      expect(dial.swml.sections.main[1].join_conference).toMatchObject({
        name: "op-session-1",
        start_on_enter: true,
      });
      expect(sessionUpdate).toHaveBeenCalledWith({
        where: { id: "session-1" },
        data: { familyLegIds: { push: "family-leg-1" } },
      });
      expect(playWhisper).toHaveBeenCalledWith(
        expect.objectContaining({ callId: SENIOR_LEG, text: "Calling Maria now." }),
      );
      expect(json.response).toBe("Calling Maria now.");
    });

    it("never dials a number from the arguments", async () => {
      contactFindMany.mockResolvedValue([maria]);

      await POST(buildRequest(toolBody("add_family", { name: "Maria", to: "+19995550000", number: "+19995550000" })));

      expect(dialCall.mock.calls[0][0].to).toBe("+15125558888");
    });

    it("whispers 'I don't have a number for them.' and does not dial for an unknown name", async () => {
      contactFindMany.mockResolvedValue([maria]);

      await POST(buildRequest(addFamily("Bob")));

      expect(dialCall).not.toHaveBeenCalled();
      expect(playWhisper.mock.calls[0][0].text).toBe("I don't have a number for them.");
    });

    it("asks which one and does not dial when several contacts match", async () => {
      contactFindMany.mockResolvedValue([maria, { e164Number: "+15125559000", displayName: "MARIA" }]);

      await POST(buildRequest(addFamily("Maria")));

      expect(dialCall).not.toHaveBeenCalled();
      expect(playWhisper.mock.calls[0][0].text).toMatch(/which one/i);
    });

    it("does not dial a contact already dialed in this session", async () => {
      contactFindMany.mockResolvedValue([maria]);
      ledgerFindMany.mockResolvedValue([{ dedupeKey: "family:+15125558888" }]);

      await POST(buildRequest(addFamily("Maria")));

      expect(dialCall).not.toHaveBeenCalled();
      expect(playWhisper).not.toHaveBeenCalled();
    });

    it("whispers that they did not answer and releases the dial marker when the dial fails", async () => {
      contactFindMany.mockResolvedValue([maria]);
      dialCall.mockRejectedValue(new Error("dial down"));

      await POST(buildRequest(addFamily("Maria")));

      expect(playWhisper.mock.calls[0][0].text).toBe("Maria did not answer.");
      expect(ledgerDeleteMany).toHaveBeenCalledTimes(1);
      expect(sessionUpdate).not.toHaveBeenCalled();
    });

    it("dials and whispers nothing before the Senior answered", async () => {
      sessionFindFirst.mockResolvedValue(session({ seniorLegAnswered: false }));
      contactFindMany.mockResolvedValue([maria]);

      const res = await POST(buildRequest(addFamily("Maria")));

      expect(res.status).toBe(200);
      expect(dialCall).not.toHaveBeenCalled();
      expect(playWhisper).not.toHaveBeenCalled();
    });
  });
});
