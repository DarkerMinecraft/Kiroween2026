import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Tests for `/api/telephony/dial-status` and `/api/telephony/conference-status`
// (task 6.6). Prisma and SignalWire REST are mocked; `resolveHangupOutcome` and
// `claimOutcome` run for real against a small in-memory CallSession so the
// first-terminal-cause-wins race can be exercised in both orders.
//
// Validates: Requirements 5.3-5.12, 13.5, 13.10, 14.3

const SECRET = "status-secret";
const INBOUND = "call-caller";
const SENIOR_LEG = "call-senior";
const FAMILY_LEG = "call-family";
const CONFERENCE = "op-session-1";

interface FakeSession {
  id: string;
  conferenceName: string;
  inboundCallId: string;
  seniorLegId: string | null;
  seniorLegAnswered: boolean;
  seniorJoined: boolean;
  familyLegIds: string[];
  callRecordId: string | null;
  outcome: string | null;
  endedAt: Date | null;
}

let db: FakeSession;

const endCall = vi.fn();
const playWhisper = vi.fn();
const recordUpdateMany = vi.fn();

const matchesOr = (session: FakeSession, or: Array<Record<string, unknown>>): boolean =>
  or.some((clause) => {
    if (clause.inboundCallId !== undefined) return clause.inboundCallId === session.inboundCallId;
    if (clause.seniorLegId !== undefined) return clause.seniorLegId === session.seniorLegId;
    if (clause.conferenceName !== undefined) return clause.conferenceName === session.conferenceName;
    const family = clause.familyLegIds as { has?: string } | undefined;
    return family?.has !== undefined && session.familyLegIds.includes(family.has);
  });

vi.mock("@/lib/prisma", () => ({
  prisma: {
    callSession: {
      findFirst: async (args: { where: { OR: Array<Record<string, unknown>> } }) =>
        matchesOr(db, args.where.OR) ? { ...db, familyLegIds: [...db.familyLegIds] } : null,
      updateMany: async (args: { where: Record<string, unknown>; data: Partial<FakeSession> }) => {
        const { where, data } = args;
        if (where.id !== db.id) return { count: 0 };
        if (where.outcome === null && db.outcome !== null) return { count: 0 };
        if (where.seniorLegAnswered === false && db.seniorLegAnswered) return { count: 0 };
        if (where.seniorJoined === false && db.seniorJoined) return { count: 0 };
        Object.assign(db, data);
        return { count: 1 };
      },
    },
    callRecord: { updateMany: (...a: unknown[]) => recordUpdateMany(...a) },
  },
}));

vi.mock("@/lib/signalwire", () => ({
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

/** Runs deferred teardown work, skipping the playback wait with fake timers. */
const runAfter = async () => {
  const work = (async () => {
    while (afterCallbacks.length > 0) await afterCallbacks.shift()?.();
  })();
  await vi.advanceTimersByTimeAsync(10_000);
  await work;
};

let dialPOST: typeof import("./dial-status/route").POST;
let conferencePOST: typeof import("./conference-status/route").POST;

const request = (path: string, body: unknown, token: string | null = SECRET, headers: Record<string, string> = {}) => {
  const url = new URL(`https://mabel.example.com/api/telephony/${path}`);
  if (token !== null) url.searchParams.set("token", token);
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};

const dialBody = (callId: string, callState: string) => ({
  event_type: "calling.call.state",
  params: { call_id: callId, call_state: callState },
});

const confBody = (status: string, callId: string, size: number) => ({
  event_type: "calling.conference",
  params: { status, call_id: callId, size, name: CONFERENCE },
});

const sendDial = (callId: string, state: string) =>
  dialPOST(request("dial-status", dialBody(callId, state)));
const sendConf = (status: string, callId: string, size: number) =>
  conferencePOST(request("conference-status", confBody(status, callId, size)));

const endedLegs = () => endCall.mock.calls.map((call) => call[0] as string);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  db = {
    id: "session-1",
    conferenceName: CONFERENCE,
    inboundCallId: INBOUND,
    seniorLegId: SENIOR_LEG,
    seniorLegAnswered: false,
    seniorJoined: false,
    familyLegIds: [FAMILY_LEG],
    callRecordId: "record-1",
    outcome: null,
    endedAt: null,
  };
  endCall.mockReset().mockResolvedValue(undefined);
  playWhisper.mockReset().mockResolvedValue(undefined);
  recordUpdateMany.mockReset().mockResolvedValue({ count: 1 });
  afterCallbacks.length = 0;
  dialPOST ??= (await import("./dial-status/route")).POST;
  conferencePOST ??= (await import("./conference-status/route")).POST;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("status routes: auth and body", () => {
  it.each([
    ["dial-status", () => dialPOST],
    ["conference-status", () => conferencePOST],
  ])("%s returns 401 on a bad or missing token", async (path, route) => {
    expect((await route()(request(path, dialBody(SENIOR_LEG, "answered"), "wrong"))).status).toBe(401);
    expect((await route()(request(path, dialBody(SENIOR_LEG, "answered"), null))).status).toBe(401);
    expect(db.seniorLegAnswered).toBe(false);
  });

  it.each([
    ["dial-status", () => dialPOST],
    ["conference-status", () => conferencePOST],
  ])("%s returns 400 on a body that is not a JSON object", async (path, route) => {
    expect((await route()(request(path, "not json"))).status).toBe(400);
    expect((await route()(request(path, "[1]"))).status).toBe(400);
  });

  it("returns 401 when an X-Signalwire-Signature header is present but invalid", async () => {
    vi.stubEnv("SIGNALWIRE_SIGNING_KEY", "test-signing-key");
    const response = await dialPOST(
      request("dial-status", dialBody(SENIOR_LEG, "answered"), SECRET, { "x-signalwire-signature": "deadbeef" }),
    );
    expect(response.status).toBe(401);
    expect(db.seniorLegAnswered).toBe(false);
  });

  it("returns 200 and does nothing for an unknown call id", async () => {
    const response = await sendDial("call-unknown", "ended");
    expect(response.status).toBe(200);
    expect(db.outcome).toBeNull();
    expect(endCall).not.toHaveBeenCalled();
  });
});

describe("dial-status", () => {
  it("sets seniorLegAnswered on answered for the Senior leg, without an outcome", async () => {
    expect((await sendDial(SENIOR_LEG, "answered")).status).toBe(200);
    expect(db.seniorLegAnswered).toBe(true);
    expect(db.outcome).toBeNull();
    expect(endCall).not.toHaveBeenCalled();
  });

  it("applies a duplicate answered callback once without error", async () => {
    await sendDial(SENIOR_LEG, "answered");
    expect((await sendDial(SENIOR_LEG, "answered")).status).toBe(200);
    expect(db.seniorLegAnswered).toBe(true);
  });

  it("ignores ringing and Family leg callbacks", async () => {
    await sendDial(SENIOR_LEG, "ringing");
    await sendDial(FAMILY_LEG, "answered");
    await sendDial(FAMILY_LEG, "ended");
    await runAfter();
    expect(db.seniorLegAnswered).toBe(false);
    expect(db.outcome).toBeNull();
    expect(endCall).not.toHaveBeenCalled();
  });

  it("claims senior_no_answer and ends the Caller's call when the Senior leg ends before the join", async () => {
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(db.outcome).toBe("senior_no_answer");
    expect(db.endedAt).toBeInstanceOf(Date);
    expect(endedLegs()).toEqual([INBOUND]);
    expect(playWhisper).not.toHaveBeenCalled();
    expect(recordUpdateMany).toHaveBeenCalledWith({
      where: { id: "record-1" },
      data: { endedAt: db.endedAt },
    });
  });

  it("treats a duplicate ended callback as a no-op", async () => {
    await sendDial(SENIOR_LEG, "ended");
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(endedLegs()).toEqual([INBOUND]);
    expect(recordUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("ends every leg as connected when the Senior leg ends after the join", async () => {
    db.seniorJoined = true;
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(db.outcome).toBe("connected");
    expect(endedLegs().sort()).toEqual([FAMILY_LEG, INBOUND].sort());
  });

  it("still ends the Caller's call when the optional record update fails", async () => {
    recordUpdateMany.mockRejectedValue(new Error("db down"));
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(endedLegs()).toEqual([INBOUND]);
  });

  it("skips the record update when the session has no CallRecord", async () => {
    db.callRecordId = null;
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(db.outcome).toBe("senior_no_answer");
    expect(recordUpdateMany).not.toHaveBeenCalled();
  });
});

describe("conference-status", () => {
  it("sets seniorJoined when the Senior leg joins", async () => {
    expect((await sendConf("participant-join", SENIOR_LEG, 2)).status).toBe(200);
    expect(db.seniorJoined).toBe(true);
    expect(db.outcome).toBeNull();
  });

  it("does not set seniorJoined when the Caller joins", async () => {
    await sendConf("participant-join", INBOUND, 1);
    expect(db.seniorJoined).toBe(false);
  });

  it("plays 'The caller hung up.' then ends the Senior leg when the Caller leaves and the Senior answered", async () => {
    db.seniorLegAnswered = true;
    await sendConf("participant-leave", INBOUND, 0);
    await runAfter();
    expect(db.outcome).toBe("caller_hung_up");
    expect(playWhisper).toHaveBeenCalledTimes(1);
    expect(playWhisper.mock.calls[0][0]).toMatchObject({ callId: SENIOR_LEG, text: "The caller hung up." });
    expect(endedLegs()).toEqual([SENIOR_LEG]);
  });

  it("ends the Senior leg with no message when the Caller leaves and the Senior is still ringing", async () => {
    await sendConf("participant-leave", INBOUND, 0);
    await runAfter();
    expect(db.outcome).toBe("caller_hung_up");
    expect(playWhisper).not.toHaveBeenCalled();
    expect(endedLegs()).toEqual([SENIOR_LEG]);
  });

  it("treats participant-leave with size 0 and an unrecognised participant as the Caller hanging up", async () => {
    db.seniorLegAnswered = true;
    await sendConf("participant-leave", "call-other", 0);
    await runAfter();
    expect(db.outcome).toBe("caller_hung_up");
    expect(playWhisper).toHaveBeenCalledTimes(1);
  });

  it("ignores a leave from an unrecognised participant when the Conference is not empty", async () => {
    await sendConf("participant-leave", "call-other", 1);
    await runAfter();
    expect(db.outcome).toBeNull();
  });

  it("records connected, whispers and ends the Senior and Family legs when the Caller leaves after the join", async () => {
    db.seniorJoined = true;
    db.seniorLegAnswered = true;
    await sendConf("participant-leave", INBOUND, 1);
    await runAfter();
    expect(db.outcome).toBe("connected");
    expect(playWhisper.mock.calls[0][0]).toMatchObject({ callId: SENIOR_LEG, text: "The caller hung up." });
    expect(endedLegs().sort()).toEqual([FAMILY_LEG, SENIOR_LEG].sort());
  });

  it("ends every other leg as connected when the Senior leaves", async () => {
    db.seniorJoined = true;
    await sendConf("participant-leave", SENIOR_LEG, 1);
    await runAfter();
    expect(db.outcome).toBe("connected");
    expect(playWhisper).not.toHaveBeenCalled();
    expect(endedLegs().sort()).toEqual([FAMILY_LEG, INBOUND].sort());
  });

  it("treats a Senior leave as joined even when the join callback was lost", async () => {
    await sendConf("participant-leave", SENIOR_LEG, 1);
    await runAfter();
    expect(db.outcome).toBe("connected");
  });

  it("handles conference-end as the Caller being gone", async () => {
    await sendConf("conference-end", INBOUND, 0);
    await runAfter();
    expect(db.outcome).toBe("caller_hung_up");
  });

  it("finds the session by Conference name when the participant id is unknown", async () => {
    db.seniorJoined = true;
    await conferencePOST(
      request("conference-status", { event_type: "calling.conference", params: { status: "conference-end", name: CONFERENCE } }),
    );
    await runAfter();
    expect(db.outcome).toBe("connected");
  });

  it("applies a duplicate Caller leave once", async () => {
    db.seniorLegAnswered = true;
    await sendConf("participant-leave", INBOUND, 0);
    await sendConf("participant-leave", INBOUND, 0);
    await runAfter();
    expect(playWhisper).toHaveBeenCalledTimes(1);
    expect(endedLegs()).toEqual([SENIOR_LEG]);
  });
});

describe("racing Caller-end and Senior-end callbacks (Req 5.12)", () => {
  it("Caller end wins: the later Senior-leg end takes no action", async () => {
    db.seniorLegAnswered = true;
    await sendConf("participant-leave", INBOUND, 0);
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(db.outcome).toBe("caller_hung_up");
    expect(playWhisper).toHaveBeenCalledTimes(1);
    expect(endedLegs()).toEqual([SENIOR_LEG]);
  });

  it("Senior end wins: the later Caller leave takes no action", async () => {
    db.seniorLegAnswered = true;
    await sendDial(SENIOR_LEG, "ended");
    await sendConf("participant-leave", INBOUND, 0);
    await runAfter();
    expect(db.outcome).toBe("senior_no_answer");
    expect(playWhisper).not.toHaveBeenCalled();
    expect(endedLegs()).toEqual([INBOUND]);
  });

  it.each([
    ["Caller leave first", true],
    ["Senior end first", false],
  ])("concurrent delivery, %s: exactly one outcome and one set of actions", async (_label, callerFirst) => {
    db.seniorLegAnswered = true;
    const caller = () => sendConf("participant-leave", INBOUND, 0);
    const senior = () => sendDial(SENIOR_LEG, "ended");
    await Promise.all(callerFirst ? [caller(), senior()] : [senior(), caller()]);
    await runAfter();
    const winner = db.outcome;
    expect(["caller_hung_up", "senior_no_answer"]).toContain(winner);
    if (winner === "caller_hung_up") {
      expect(endedLegs()).toEqual([SENIOR_LEG]);
    } else {
      expect(endedLegs()).toEqual([INBOUND]);
      expect(playWhisper).not.toHaveBeenCalled();
    }
    expect(recordUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("after the join, Caller leave and Senior leave resolve once as connected", async () => {
    db.seniorJoined = true;
    db.seniorLegAnswered = true;
    await sendConf("participant-leave", INBOUND, 1);
    await sendConf("participant-leave", SENIOR_LEG, 0);
    await sendDial(SENIOR_LEG, "ended");
    await runAfter();
    expect(db.outcome).toBe("connected");
    expect(playWhisper).toHaveBeenCalledTimes(1);
    expect(endedLegs().sort()).toEqual([FAMILY_LEG, SENIOR_LEG].sort());
  });
});
