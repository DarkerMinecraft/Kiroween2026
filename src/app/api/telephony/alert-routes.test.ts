import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Tests for `/api/telephony/alert-status` and `/api/telephony/alert-join` (task 6.7).
// Prisma is replaced by a small in-memory fake; SignalWire is never called.
// The press-1 flow is UNVERIFIED on a real call.
//
// Validates: Requirements 11.3a, 11.5a, 11.7, 11.9, 13.5, 13.6

const SECRET = "alert-secret";
const SESSION_ID = "sess-1";
const ALERT_LEG = "call-alert";

interface FakeSession {
  id: string;
  conferenceName: string;
  alertCallPlaced: boolean;
  outcome: string | null;
  endedAt: Date | null;
  familyLegIds: string[];
}

let session: FakeSession;
let ledger: Map<string, string>;

const uniqueError = () => Object.assign(new Error("unique"), { code: "P2002" });

vi.mock("@/lib/prisma", () => ({
  prisma: {
    callSession: {
      findUnique: async (args: { where: { id: string } }) =>
        args.where.id === session.id ? { ...session, familyLegIds: [...session.familyLegIds] } : null,
      findFirst: async (args: { where: { familyLegIds: { has: string } } }) =>
        session.familyLegIds.includes(args.where.familyLegIds.has) ? { id: session.id } : null,
      updateMany: async (args: {
        where: { id: string; alertCallPlaced?: boolean; NOT?: { familyLegIds: { has: string } } };
        data: { alertCallPlaced?: boolean; familyLegIds?: { push: string } };
      }) => {
        const { where, data } = args;
        if (where.id !== session.id) return { count: 0 };
        if (where.alertCallPlaced !== undefined && where.alertCallPlaced !== session.alertCallPlaced) {
          return { count: 0 };
        }
        if (where.NOT && session.familyLegIds.includes(where.NOT.familyLegIds.has)) return { count: 0 };
        if (data.alertCallPlaced !== undefined) session.alertCallPlaced = data.alertCallPlaced;
        if (data.familyLegIds) session.familyLegIds.push(data.familyLegIds.push);
        return { count: 1 };
      },
    },
    processedToolCall: {
      create: async (args: { data: { dedupeKey: string; responseJson: string } }) => {
        if (ledger.has(args.data.dedupeKey)) throw uniqueError();
        ledger.set(args.data.dedupeKey, args.data.responseJson);
        return {};
      },
      findUnique: async (args: { where: { callSessionId_dedupeKey: { dedupeKey: string } } }) => {
        const value = ledger.get(args.where.callSessionId_dedupeKey.dedupeKey);
        return value === undefined ? null : { responseJson: value };
      },
      updateMany: async (args: {
        where: { dedupeKey: string; responseJson: { in: string[] } };
        data: { responseJson: string };
      }) => {
        const current = ledger.get(args.where.dedupeKey);
        if (current === undefined || !args.where.responseJson.in.includes(current)) return { count: 0 };
        ledger.set(args.where.dedupeKey, args.data.responseJson);
        return { count: 1 };
      },
    },
  },
}));

import { POST as alertJoin } from "./alert-join/route";
import { POST as alertStatus } from "./alert-status/route";

const post = (path: string, body: unknown, query: Record<string, string> = {}, headers: Record<string, string> = {}) => {
  const url = new URL(`https://app.test${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return new NextRequest(url, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};

const statusEvent = (state: string, callId = ALERT_LEG) => ({
  event_type: "calling.call.state",
  params: { call_id: callId, call_state: state },
});

const sendStatus = (state: string, callId = ALERT_LEG) =>
  alertStatus(post("/api/telephony/alert-status", statusEvent(state, callId), { token: SECRET, session: SESSION_ID }));

const storedState = () => ledger.get(`alert-leg:${ALERT_LEG}`);

beforeEach(() => {
  process.env.TELEPHONY_WEBHOOK_SECRET = SECRET;
  session = {
    id: SESSION_ID,
    conferenceName: "op-session-1",
    alertCallPlaced: true,
    outcome: null,
    endedAt: null,
    familyLegIds: [],
  };
  ledger = new Map();
});

describe("alert-status auth and body", () => {
  it("returns 401 without the token", async () => {
    const response = await alertStatus(post("/api/telephony/alert-status", statusEvent("ringing")));
    expect(response.status).toBe(401);
  });

  it("returns 401 for a present but invalid signature", async () => {
    const response = await alertStatus(
      post("/api/telephony/alert-status", statusEvent("ringing"), { token: SECRET }, { "x-signalwire-signature": "bad" }),
    );
    expect(response.status).toBe(401);
  });

  it("returns 400 for a body that is not a JSON object", async () => {
    const response = await alertStatus(post("/api/telephony/alert-status", "not json", { token: SECRET }));
    expect(response.status).toBe(400);
  });

  it("returns 200 and changes nothing for an unknown state or missing call id", async () => {
    expect((await sendStatus("weird")).status).toBe(200);
    const noId = await alertStatus(
      post("/api/telephony/alert-status", { params: { call_state: "ringing" } }, { token: SECRET, session: SESSION_ID }),
    );
    expect(noId.status).toBe(200);
    expect(ledger.size).toBe(0);
  });

  it("accepts a flat body with call_id and call_state", async () => {
    const response = await alertStatus(
      post("/api/telephony/alert-status", { call_id: ALERT_LEG, call_state: "ringing" }, { token: SECRET, session: SESSION_ID }),
    );
    expect(response.status).toBe(200);
    expect(storedState()).toBe("ringing");
  });
});

describe("alert-status duplicate and out-of-order states", () => {
  it("applies an in-order sequence and ignores repeats", async () => {
    for (const state of ["ringing", "ringing", "answered", "answered", "ended", "ended"]) {
      expect((await sendStatus(state)).status).toBe(200);
    }
    expect(storedState()).toBe("ended");
  });

  it.each([
    [["ended", "answered", "ringing"], "ended"],
    [["answered", "ringing", "ended", "ringing", "answered"], "ended"],
    [["answered", "ringing", "answered"], "answered"],
    [["ringing", "answered", "ringing", "ringing"], "answered"],
  ])("keeps the highest-ranked state for %j", async (sequence, expected) => {
    for (const state of sequence) expect((await sendStatus(state)).status).toBe(200);
    expect(storedState()).toBe(expected);
  });

  it("drops anything after ended and keeps tracking legs separately", async () => {
    await sendStatus("ended");
    await sendStatus("ringing");
    await sendStatus("ringing", "call-other");
    expect(storedState()).toBe("ended");
    expect(ledger.get("alert-leg:call-other")).toBe("ringing");
  });

  it("never releases the claim for a repeated or late failed state", async () => {
    await sendStatus("ringing");
    await sendStatus("failed");
    await sendStatus("failed");
    expect(session.alertCallPlaced).toBe(true);
  });
});

describe("alert-status claim release", () => {
  it("releases the claim when the dial fails before ringing", async () => {
    await sendStatus("failed");
    expect(session.alertCallPlaced).toBe(false);
  });

  it("keeps the claim for ended, no-answer and answered legs", async () => {
    await sendStatus("ringing");
    await sendStatus("answered");
    await sendStatus("ended");
    expect(session.alertCallPlaced).toBe(true);
  });

  it("returns 200 for an unknown session without touching anything", async () => {
    const response = await alertStatus(
      post("/api/telephony/alert-status", statusEvent("failed"), { token: SECRET, session: "nope" }),
    );
    expect(response.status).toBe(200);
    expect(session.alertCallPlaced).toBe(true);
    expect(ledger.size).toBe(0);
  });
});

describe("alert-join", () => {
  const joinBody = { call: { call_id: ALERT_LEG }, vars: { prompt_value: "1" } };

  it("requires the Webhook_Token", async () => {
    const noToken = await alertJoin(post("/api/telephony/alert-join", joinBody, { session: SESSION_ID }));
    const badToken = await alertJoin(post("/api/telephony/alert-join", joinBody, { session: SESSION_ID, token: "wrong" }));
    expect(noToken.status).toBe(401);
    expect(badToken.status).toBe(401);
    expect(session.familyLegIds).toEqual([]);
  });

  it("returns 401 for a present but invalid signature", async () => {
    const response = await alertJoin(
      post("/api/telephony/alert-join", joinBody, { session: SESSION_ID, token: SECRET }, { "x-signalwire-signature": "bad" }),
    );
    expect(response.status).toBe(401);
  });

  it("joins a live session to the Conference with a status callback and stores the leg id", async () => {
    const response = await alertJoin(
      post("/api/telephony/alert-join", joinBody, { session: SESSION_ID, token: SECRET }),
    );
    expect(response.status).toBe(200);
    const document = await response.json();
    const join = document.sections.main.find((verb: Record<string, unknown>) => "join_conference" in verb)
      .join_conference;
    expect(join.name).toBe("op-session-1");
    expect(join.start_on_enter).toBe(true);
    expect(join.status_callback).toContain("/api/telephony/conference-status");
    expect(join.status_callback_event).toBe("join leave end");
    expect(session.familyLegIds).toEqual([ALERT_LEG]);
  });

  it("stores the leg id once when the request is repeated", async () => {
    for (let i = 0; i < 2; i += 1) {
      await alertJoin(post("/api/telephony/alert-join", joinBody, { session: SESSION_ID, token: SECRET }));
    }
    expect(session.familyLegIds).toEqual([ALERT_LEG]);
  });

  const expectEnded = async (response: Response) => {
    expect(response.status).toBe(200);
    const text = JSON.stringify(await response.json());
    expect(text).toContain("The call has ended.");
    expect(text).toContain("hangup");
    expect(text).not.toContain("join_conference");
  };

  it("plays the ended message and hangs up when the session has ended", async () => {
    session.outcome = "connected";
    session.endedAt = new Date();
    await expectEnded(
      await alertJoin(post("/api/telephony/alert-join", joinBody, { session: SESSION_ID, token: SECRET })),
    );
    expect(session.familyLegIds).toEqual([]);
  });

  it("plays the ended message for an unknown or missing session", async () => {
    await expectEnded(await alertJoin(post("/api/telephony/alert-join", joinBody, { session: "nope", token: SECRET })));
    await expectEnded(await alertJoin(post("/api/telephony/alert-join", joinBody, { token: SECRET })));
  });
});
