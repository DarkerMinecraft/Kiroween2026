import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Integration tests for `/api/telephony/inbound` (task 8.3).
//
// The handler resolves a Senior by the dialed Protection_Number, applies the
// forwarding gate, normalizes the caller number, and returns one of three SWML
// documents: known-contact connect, unknown-caller AI screening, or
// forwarding-inactive hangup. `@/lib/prisma` is mocked so the Senior lookup and
// Call_Record writes are controlled per test; the shared-secret token is
// supplied via `?token=` and validated against TELEPHONY_WEBHOOK_SECRET.
//
// Validates: Requirements 1.1-1.8, 5.4, 6.1, 6.3, 11.3, 11.4, 13.5-13.9, 17.1, 18.5, 19.2

const WEBHOOK_SECRET = "s3cr3t-webhook-token";
const PROTECTION_NUMBER = "+15125550000";
const PERSONAL_NUMBER = "+15125559999";
const KNOWN_CONTACT = "+15125551234";

/** Prisma mock surface the inbound handler touches. */
const seniorFindFirst = vi.fn();
const callRecordCreate = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      findFirst: (...args: unknown[]) => seniorFindFirst(...args),
    },
    callRecord: {
      create: (...args: unknown[]) => callRecordCreate(...args),
    },
  },
}));

// Imported after vi.mock so the handler binds to the mocked prisma.
let POST: typeof import("./route").POST;

beforeEach(async () => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");

  seniorFindFirst.mockReset();
  callRecordCreate.mockReset();
  callRecordCreate.mockResolvedValue({ id: "cr-1" });

  ({ POST } = await import("./route"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/**
 * Builds a Senior row shaped like the handler's `include`. Overrides let each
 * test toggle consent/subscription/known contacts.
 */
const buildSenior = (
  overrides: Partial<{
    consent: { withdrawn: boolean } | null;
    subscription: { state: string } | null;
    knownContacts: ReadonlyArray<{ e164Number: string; displayName: string | null }>;
    blockedNumbers: ReadonlyArray<{ e164Number: string }>;
    partnerMembership: unknown;
    protectionNumber: { e164Number: string; personalNumber: string } | null;
  }> = {},
) => ({
  id: "senior-1",
  protectionNumber:
    overrides.protectionNumber === undefined
      ? { e164Number: PROTECTION_NUMBER, personalNumber: PERSONAL_NUMBER }
      : overrides.protectionNumber,
  knownContacts: overrides.knownContacts ?? [],
  blockedNumbers: overrides.blockedNumbers ?? [],
  consent: overrides.consent === undefined ? { withdrawn: false } : overrides.consent,
  subscription:
    overrides.subscription === undefined ? { state: "active" } : overrides.subscription,
  partnerMembership:
    overrides.partnerMembership === undefined ? null : overrides.partnerMembership,
});

/** Builds a JSON POST NextRequest with the given token and call body. */
const buildRequest = (
  token: string | null,
  body: Record<string, unknown>,
): NextRequest => {
  const url = new URL("https://mabel.example.com/api/telephony/inbound");
  if (token !== null) url.searchParams.set("token", token);
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
};

describe("POST /api/telephony/inbound", () => {
  it("rejects a missing token with 401 and touches no data", async () => {
    const response = await POST(buildRequest(null, { call: { to: PROTECTION_NUMBER } }));

    expect(response.status).toBe(401);
    expect(seniorFindFirst).not.toHaveBeenCalled();
    expect(callRecordCreate).not.toHaveBeenCalled();
  });

  it("rejects a bad token with 401", async () => {
    const response = await POST(
      buildRequest("wrong-token", { call: { to: PROTECTION_NUMBER } }),
    );

    expect(response.status).toBe(401);
    expect(seniorFindFirst).not.toHaveBeenCalled();
  });

  it("connects a known contact straight through (Req 5.4)", async () => {
    seniorFindFirst.mockResolvedValue(
      buildSenior({
        knownContacts: [{ e164Number: KNOWN_CONTACT, displayName: "Daughter" }],
      }),
    );

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: KNOWN_CONTACT },
      }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();
    expect(doc.sections.main[0]).toEqual({ answer: {} });
    expect(doc.sections.main[1].connect).toMatchObject({
      to: PERSONAL_NUMBER,
      from: PROTECTION_NUMBER,
      timeout: 30,
    });
    expect(doc.sections.main[1].connect.result.failed[0].transfer.dest).toContain(
      "/api/telephony/unreachable",
    );

    // A connected Call_Record stamped with the display name is written.
    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    const { data } = callRecordCreate.mock.calls[0][0];
    expect(data).toMatchObject({
      seniorId: "senior-1",
      callerNumber: KNOWN_CONTACT,
      knownContactName: "Daughter",
      disposition: "connected",
      screeningOutcome: "known_contact",
    });
  });

  it("hands an unknown caller to the AI screening block (Req 6.1)", async () => {
    seniorFindFirst.mockResolvedValue(
      buildSenior({
        knownContacts: [{ e164Number: KNOWN_CONTACT, displayName: "Daughter" }],
      }),
    );

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: "+15125558888", call_id: "call-xyz" },
      }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();

    const aiInstruction = doc.sections.main.find(
      (instruction: Record<string, unknown>) => "ai" in instruction,
    );
    expect(aiInstruction).toBeDefined();
    const ai = aiInstruction.ai as Record<string, unknown>;
    expect(ai.params).toEqual({
      static_greeting: "This line is protected by the Operator. Who's calling, and what's it about?",
      inactivity_timeout: 60000,
      attention_timeout: 20000,
    });

    // connect_call carries the token and the Senior id (Req 4.1, 17.1).
    const functions = (ai.SWAIG as { functions: Record<string, unknown>[] }).functions;
    const connect = functions.find((f) => f.function === "connect_call") as Record<string, string>;
    const connectUrl = new URL(connect.web_hook_url);
    expect(connectUrl.pathname).toBe("/api/telephony/swaig");
    expect(connectUrl.searchParams.get("token")).toBe(WEBHOOK_SECRET);
    expect(connectUrl.searchParams.get("senior")).toBe("senior-1");

    // The post_prompt_url points back at the report endpoint and carries the
    // token plus the forwarded call id.
    const postPromptUrl = new URL(ai.post_prompt_url as string);
    expect(postPromptUrl.pathname).toBe("/api/telephony/report");
    expect(postPromptUrl.searchParams.get("token")).toBe(WEBHOOK_SECRET);
    expect(postPromptUrl.searchParams.get("call")).toBe("call-xyz");
    expect(postPromptUrl.searchParams.get("senior")).toBe("senior-1");

    // A known caller did not match, so no connected record is written here.
    expect(callRecordCreate).not.toHaveBeenCalled();
  });

  it("builds post_prompt_url from APP_BASE_URL, not from the request URL", async () => {
    vi.stubEnv("APP_BASE_URL", "https://fake-tunnel.example.app");
    seniorFindFirst.mockResolvedValue(buildSenior());
    const url = new URL("http://localhost:3001/api/telephony/inbound");
    url.searchParams.set("token", WEBHOOK_SECRET);
    const response = await POST(
      new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          call: { to: PROTECTION_NUMBER, from_number: "+15125558888", call_id: "call-xyz" },
        }),
      }),
    );
    const doc = await response.json();
    const ai = doc.sections.main.find((i: Record<string, unknown>) => "ai" in i).ai;
    const postPromptUrl = new URL(ai.post_prompt_url as string);
    expect(postPromptUrl.origin).toBe("https://fake-tunnel.example.app");
    expect(postPromptUrl.pathname).toBe("/api/telephony/report");
    expect(postPromptUrl.searchParams.get("token")).toBe(WEBHOOK_SECRET);
    expect(postPromptUrl.searchParams.get("senior")).toBe("senior-1");
    expect(postPromptUrl.searchParams.get("call")).toBe("call-xyz");
  });

  it("records a normalization-failure indication for an unparseable caller (Req 11.4)", async () => {
    seniorFindFirst.mockResolvedValue(buildSenior());

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: "not-a-number" },
      }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();
    expect(doc.sections.main.some((i: Record<string, unknown>) => "ai" in i)).toBe(true);

    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    const { data } = callRecordCreate.mock.calls[0][0];
    expect(data).toMatchObject({
      seniorId: "senior-1",
      rawCallerNumber: "not-a-number",
      normalizationFailed: true,
      disposition: "unscreened",
    });
  });

  it("hangs up and logs a not-forwarded record when consent is withdrawn (Req 6.3)", async () => {
    seniorFindFirst.mockResolvedValue(buildSenior({ consent: { withdrawn: true } }));

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: KNOWN_CONTACT },
      }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();
    expect(doc.sections.main.some((i: Record<string, unknown>) => "hangup" in i)).toBe(true);

    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    const { data } = callRecordCreate.mock.calls[0][0];
    expect(data).toMatchObject({
      seniorId: "senior-1",
      disposition: "not_forwarded",
      screeningOutcome: "not_forwarded",
    });
  });

  it("hangs up and logs a not-forwarded record when the subscription is inactive (Req 6.3)", async () => {
    seniorFindFirst.mockResolvedValue(
      buildSenior({ subscription: { state: "past_due" } }),
    );

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: KNOWN_CONTACT },
      }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();
    expect(doc.sections.main.some((i: Record<string, unknown>) => "hangup" in i)).toBe(true);

    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    expect(callRecordCreate.mock.calls[0][0].data.disposition).toBe("not_forwarded");
  });

  it("hangs up for an unknown Protection_Number without writing a record", async () => {
    seniorFindFirst.mockResolvedValue(null);

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, { call: { to: "+15120000000" } }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();
    expect(doc.sections.main.some((i: Record<string, unknown>) => "hangup" in i)).toBe(true);
    expect(callRecordCreate).not.toHaveBeenCalled();
  });

  it("hangs up on a Blocked_Number without dialing and records it (Req 1.4)", async () => {
    seniorFindFirst.mockResolvedValue(
      buildSenior({ blockedNumbers: [{ e164Number: "+15125557777" }] }),
    );

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: "+15125557777" },
      }),
    );

    const doc = await response.json();
    const verbs = doc.sections.main.flatMap((i: Record<string, unknown>) => Object.keys(i));
    expect(verbs).toContain("hangup");
    expect(verbs).not.toContain("connect");
    expect(verbs).not.toContain("ai");

    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      seniorId: "senior-1",
      callerNumber: "+15125557777",
      screeningOutcome: "blocked",
      disposition: "blocked",
    });
  });

  it("classifies a number that is both Blocked and Saved as Blocked (Req 1.5)", async () => {
    seniorFindFirst.mockResolvedValue(
      buildSenior({
        knownContacts: [{ e164Number: KNOWN_CONTACT, displayName: "Daughter" }],
        blockedNumbers: [{ e164Number: KNOWN_CONTACT }],
      }),
    );

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: KNOWN_CONTACT },
      }),
    );

    const doc = await response.json();
    const verbs = doc.sections.main.flatMap((i: Record<string, unknown>) => Object.keys(i));
    expect(verbs).not.toContain("connect");
    expect(callRecordCreate.mock.calls[0][0].data.disposition).toBe("blocked");
  });

  it("answers 'unavailable' and records senior_no_answer when the Personal_Number is missing", async () => {
    seniorFindFirst.mockResolvedValue(
      buildSenior({ protectionNumber: { e164Number: PROTECTION_NUMBER, personalNumber: "" } }),
    );

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: "+15125558888" },
      }),
    );

    const doc = await response.json();
    const verbs = doc.sections.main.flatMap((i: Record<string, unknown>) => Object.keys(i));
    expect(verbs).not.toContain("connect");
    expect(verbs).not.toContain("ai");
    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      callerNumber: "+15125558888",
      screeningOutcome: "senior_no_answer",
      disposition: "declined",
    });
  });

  it("ends a loop call (caller is the Personal_Number) with one blocked record", async () => {
    seniorFindFirst.mockResolvedValue(buildSenior());

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: PERSONAL_NUMBER },
      }),
    );

    const doc = await response.json();
    const verbs = doc.sections.main.flatMap((i: Record<string, unknown>) => Object.keys(i));
    expect(verbs).not.toContain("connect");
    expect(verbs).not.toContain("ai");
    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      callerNumber: PERSONAL_NUMBER,
      screeningOutcome: "blocked",
      disposition: "blocked",
    });
  });

  describe("direct dial routing (protection-number-direct-dial)", () => {
    const verbsOf = (doc: { sections: { main: Record<string, unknown>[] } }) =>
      doc.sections.main.flatMap((i) => Object.keys(i));

    it("bridges a Saved_Contact with the record-specific unreachable URL and no screener", async () => {
      callRecordCreate.mockResolvedValue({ id: "cr-42" });
      seniorFindFirst.mockResolvedValue(
        buildSenior({ knownContacts: [{ e164Number: KNOWN_CONTACT, displayName: "Daughter" }] }),
      );

      const response = await POST(
        buildRequest(WEBHOOK_SECRET, {
          call: { to: PROTECTION_NUMBER, from_number: "(512) 555-1234" },
        }),
      );

      const doc = await response.json();
      const verbs = verbsOf(doc);
      expect(verbs).not.toContain("ai");
      expect(verbs).not.toContain("ai_sidecar");
      const connect = doc.sections.main.find((i: Record<string, unknown>) => "connect" in i).connect;
      expect(connect.to).toBe(PERSONAL_NUMBER);
      const failedUrl = new URL(connect.result.failed[0].transfer.dest);
      expect(failedUrl.pathname).toBe("/api/telephony/unreachable");
      expect(failedUrl.searchParams.get("record")).toBe("cr-42");
      expect(failedUrl.searchParams.get("token")).toBe(WEBHOOK_SECRET);
      expect(connect.result.default).toEqual([{ hangup: {} }]);

      expect(callRecordCreate).toHaveBeenCalledTimes(1);
      expect(callRecordCreate.mock.calls[0][0].data.callerNumber).toBe(KNOWN_CONTACT);
    });

    it("stores the original Caller number, not the Personal_Number, when the Personal_Number is missing", async () => {
      seniorFindFirst.mockResolvedValue(
        buildSenior({ protectionNumber: { e164Number: PROTECTION_NUMBER, personalNumber: "" } }),
      );

      await POST(
        buildRequest(WEBHOOK_SECRET, {
          call: { to: PROTECTION_NUMBER, from_number: "(512) 555-8888" },
        }),
      );

      expect(callRecordCreate).toHaveBeenCalledTimes(1);
      const { data } = callRecordCreate.mock.calls[0][0];
      expect(data.callerNumber).toBe("(512) 555-8888");
      expect(JSON.stringify(data)).not.toContain(PERSONAL_NUMBER);
    });

    it("applies a changed Personal_Number to the next call", async () => {
      const NEW_PERSONAL = "+15125557001";
      seniorFindFirst
        .mockResolvedValueOnce(
          buildSenior({ knownContacts: [{ e164Number: KNOWN_CONTACT, displayName: null }] }),
        )
        .mockResolvedValueOnce(
          buildSenior({
            knownContacts: [{ e164Number: KNOWN_CONTACT, displayName: null }],
            protectionNumber: { e164Number: PROTECTION_NUMBER, personalNumber: NEW_PERSONAL },
          }),
        );
      const call = { call: { to: PROTECTION_NUMBER, from_number: KNOWN_CONTACT } };

      const first = await (await POST(buildRequest(WEBHOOK_SECRET, call))).json();
      const second = await (await POST(buildRequest(WEBHOOK_SECRET, call))).json();

      const dest = (doc: { sections: { main: Record<string, unknown>[] } }) =>
        (doc.sections.main.find((i) => "connect" in i)!.connect as { to: string }).to;
      expect(dest(first)).toBe(PERSONAL_NUMBER);
      expect(dest(second)).toBe(NEW_PERSONAL);
      expect(seniorFindFirst).toHaveBeenCalledTimes(2);
      expect(callRecordCreate).toHaveBeenCalledTimes(2);
    });

    it("handles a Forwarded_Call payload exactly like a Direct_Dial_Call", async () => {
      const direct = { call: { to: PROTECTION_NUMBER, from_number: "+15125558888", call_id: "c1" } };
      const forwarded = {
        call: {
          to: PROTECTION_NUMBER,
          from_number: "+15125558888",
          call_id: "c1",
          direction: "inbound",
          headers: { "Diversion": "<sip:+15125550101@carrier.example>;reason=unconditional" },
          vars: { forwarded: "true" },
        },
      };
      seniorFindFirst.mockResolvedValue(buildSenior());

      const directDoc = await (await POST(buildRequest(WEBHOOK_SECRET, direct))).json();
      const forwardedDoc = await (await POST(buildRequest(WEBHOOK_SECRET, forwarded))).json();

      expect(forwardedDoc).toEqual(directDoc);
      expect(verbsOf(forwardedDoc)).toContain("ai");
    });

    it("marks a hidden Caller number as normalizationFailed and screens it as Unknown", async () => {
      seniorFindFirst.mockResolvedValue(buildSenior());

      const response = await POST(
        buildRequest(WEBHOOK_SECRET, { call: { to: PROTECTION_NUMBER } }),
      );

      const doc = await response.json();
      expect(verbsOf(doc)).toContain("ai");
      expect(verbsOf(doc)).not.toContain("connect");
      expect(callRecordCreate).toHaveBeenCalledTimes(1);
      expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
        normalizationFailed: true,
        disposition: "unscreened",
      });
    });

    it("writes no record in the route for a normalized Unknown caller (the report writes it)", async () => {
      seniorFindFirst.mockResolvedValue(buildSenior());

      await POST(
        buildRequest(WEBHOOK_SECRET, { call: { to: PROTECTION_NUMBER, from_number: "+15125558888" } }),
      );

      expect(callRecordCreate).not.toHaveBeenCalled();
    });
  });

  it("returns 400 for a body that is not valid JSON and takes no action (Req 13.9)", async () => {
    const url = new URL("https://mabel.example.com/api/telephony/inbound");
    url.searchParams.set("token", WEBHOOK_SECRET);
    const response = await POST(
      new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
    );

    expect(response.status).toBe(400);
    expect(seniorFindFirst).not.toHaveBeenCalled();
  });

  describe("X-Signalwire-Signature (Req 13.7, 13.8)", () => {
    const SIGNING_KEY = "signing-key";
    const body = JSON.stringify({ call: { to: PROTECTION_NUMBER, from_number: "+15125558888" } });

    const signedRequest = (signature: string): NextRequest => {
      const url = new URL("https://mabel.example.com/api/telephony/inbound");
      url.searchParams.set("token", WEBHOOK_SECRET);
      return new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-signalwire-signature": signature },
        body,
      });
    };

    it("accepts a valid signature", async () => {
      vi.stubEnv("SIGNALWIRE_SIGNING_KEY", SIGNING_KEY);
      seniorFindFirst.mockResolvedValue(buildSenior());
      const url = `https://mabel.example.com/api/telephony/inbound?token=${WEBHOOK_SECRET}`;
      const signature = createHmac("sha1", SIGNING_KEY).update(url + body).digest("hex");

      const response = await POST(signedRequest(signature));
      expect(response.status).toBe(200);
    });

    it("rejects a bad signature with 401 and takes no action", async () => {
      vi.stubEnv("SIGNALWIRE_SIGNING_KEY", SIGNING_KEY);

      const response = await POST(signedRequest("deadbeef"));
      expect(response.status).toBe(401);
      expect(seniorFindFirst).not.toHaveBeenCalled();
    });
  });

  it("answers, plays a notice and hangs up when the database fails (Req 19.2)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    seniorFindFirst.mockRejectedValue(new Error("db down"));

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        call: { to: PROTECTION_NUMBER, from_number: "+15125558888" },
      }),
    );

    expect(response.status).toBe(200);
    const doc = await response.json();
    const verbs = doc.sections.main.flatMap((i: Record<string, unknown>) => Object.keys(i));
    expect(verbs).toEqual(["answer", "play", "hangup"]);
  });
});
