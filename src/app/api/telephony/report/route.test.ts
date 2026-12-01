import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Integration tests for `/api/telephony/report` (task 8.3).
//
// This endpoint is the SignalWire AI `post_prompt_url` target. It distills the
// conversation summary into a Risk_Assessment and writes a Call_Record and
// Call_Report. It returns HTTP 200 with no SWML (Req 17.4) and rejects an
// unknown Senior id with 400 (Req 17.3). `@/lib/prisma` is mocked so the retry/failure resilience
// paths (recording failure, report-unavailable) can be exercised by making the
// mocked writes reject a controlled number of times.
//
// Validates: Requirements 6.6, 7.2, 8.3, 8.6, 14.1, 17.2, 17.3, 17.4, 20.10

const WEBHOOK_SECRET = "s3cr3t-webhook-token";
const SENIOR_ID = "senior-1";
const CALLER = "+15125558888";

/** Prisma mock surface the report handler touches. */
const callRecordCreate = vi.fn();
const callReportCreate = vi.fn();
const callReportUpsert = vi.fn();
const seniorFindUnique = vi.fn();
const sessionUpdateMany = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    callRecord: {
      create: (...args: unknown[]) => callRecordCreate(...args),
    },
    callReport: {
      create: (...args: unknown[]) => callReportCreate(...args),
      upsert: (...args: unknown[]) => callReportUpsert(...args),
    },
    seniorProfile: {
      findUnique: (...args: unknown[]) => seniorFindUnique(...args),
    },
    callSession: {
      updateMany: (...args: unknown[]) => sessionUpdateMany(...args),
    },
  },
}));

// Imported after vi.mock so the handler binds to the mocked prisma.
let POST: typeof import("./route").POST;

beforeEach(async () => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", WEBHOOK_SECRET);

  callRecordCreate.mockReset();
  callReportCreate.mockReset();
  callReportUpsert.mockReset();
  seniorFindUnique.mockReset();
  sessionUpdateMany.mockReset();

  // Sensible happy-path defaults; individual tests override as needed.
  callRecordCreate.mockResolvedValue({ id: "cr-1" });
  callReportCreate.mockResolvedValue({ id: "rep-1" });
  callReportUpsert.mockResolvedValue({ id: "rep-1" });
  seniorFindUnique.mockResolvedValue({ id: SENIOR_ID });
  sessionUpdateMany.mockResolvedValue({ count: 1 });

  ({ POST } = await import("./route"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Asserts the response is a plain 200 with no SWML document. */
const expectNoSwml = async (response: Response): Promise<void> => {
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).not.toHaveProperty("sections");
  expect(body).not.toHaveProperty("version");
};

/**
 * Builds a JSON POST Request to the report endpoint with the senior linkage and
 * caller supplied via query params and the AI summary in the body.
 */
const buildRequest = (
  token: string | null,
  body: Record<string, unknown>,
  params: Record<string, string> = {},
): Request => {
  const url = new URL("https://mabel.example.com/api/telephony/report");
  if (token !== null) url.searchParams.set("token", token);
  url.searchParams.set("senior", SENIOR_ID);
  url.searchParams.set("from", CALLER);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
};

describe("POST /api/telephony/report", () => {
  it("rejects a bad token with 403 and touches no data", async () => {
    const response = await POST(
      buildRequest("wrong", { risk_category: "spam", risk_score: 90 }),
    );

    expect(response.status).toBe(403);
    expect(callRecordCreate).not.toHaveBeenCalled();
  });

  it("returns 400 when the senior linkage is absent", async () => {
    const url = new URL("https://mabel.example.com/api/telephony/report");
    url.searchParams.set("token", WEBHOOK_SECRET);
    const response = await POST(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ risk_category: "allowed", risk_score: 10 }),
      }),
    );

    expect(response.status).toBe(400);
    expect(callRecordCreate).not.toHaveBeenCalled();
  });

  it("returns 400 and stores nothing for an unknown Senior id (Req 17.3)", async () => {
    seniorFindUnique.mockResolvedValue(null);

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, { risk_category: "allowed", risk_score: 10 }),
    );

    expect(response.status).toBe(400);
    expect(callRecordCreate).not.toHaveBeenCalled();
    expect(callReportCreate).not.toHaveBeenCalled();
  });

  it("stores a Known/Allowed summary with a connected disposition and no SWML (Req 14.1, 17.2, 17.4)", async () => {
    const response = await POST(
      buildRequest(WEBHOOK_SECRET, {
        risk_category: "allowed",
        risk_score: 12,
        stated_purpose: "appointment reminder",
        reason_text: "Caller is a clinic confirming a visit.",
      }),
    );

    await expectNoSwml(response);

    // Call_Record written with a connected disposition.
    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      seniorId: SENIOR_ID,
      disposition: "connected",
      riskCategory: "Allowed",
      riskScore: 12,
    });

    // Call_Report written with the stated purpose.
    expect(callReportCreate).toHaveBeenCalledTimes(1);
    expect(callReportCreate.mock.calls[0][0].data).toMatchObject({
      callRecordId: "cr-1",
      statedPurpose: "appointment reminder",
      riskCategory: "Allowed",
      available: true,
    });
  });

  it("stores a Spam/Fraud summary with a declined disposition and no SWML (Req 17.4)", async () => {
    const response = await POST(
      buildRequest(WEBHOOK_SECRET, { risk_category: "fraud", risk_score: 95 }),
    );

    await expectNoSwml(response);

    expect(callRecordCreate.mock.calls[0][0].data.disposition).toBe("declined");
  });

  it("records unscreened on a screening timeout with no SWML (Req 6.6)", async () => {
    const response = await POST(
      buildRequest(WEBHOOK_SECRET, { timed_out: true }),
    );

    await expectNoSwml(response);

    expect(callRecordCreate).toHaveBeenCalledTimes(1);
    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      disposition: "unscreened",
      screeningOutcome: "unscreened",
    });
    // No report is written for an unscreened call.
    expect(callReportCreate).not.toHaveBeenCalled();
  });

  it("records unscreened when the risk category is missing (Req 6.6)", async () => {
    const response = await POST(
      buildRequest(WEBHOOK_SECRET, { risk_score: 40, stated_purpose: "survey" }),
    );

    expect(response.status).toBe(200);
    expect(callRecordCreate.mock.calls[0][0].data.disposition).toBe("unscreened");
    expect(callReportCreate).not.toHaveBeenCalled();
  });

  it("defaults the stated purpose to 'undetermined' when absent (Req 8.3)", async () => {
    await POST(
      buildRequest(WEBHOOK_SECRET, { risk_category: "allowed", risk_score: 20 }),
    );

    expect(callReportCreate).toHaveBeenCalledTimes(1);
    expect(callReportCreate.mock.calls[0][0].data.statedPurpose).toBe("undetermined");
  });

  it("falls back to a recording_failure record after 3 create rejections (Req 7.2)", async () => {
    // First three attempts reject; the fourth (minimal fallback) succeeds.
    callRecordCreate
      .mockRejectedValueOnce(new Error("db down"))
      .mockRejectedValueOnce(new Error("db down"))
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce({ id: "cr-fallback" });

    const startedAt = "2026-01-01T10:00:00.000Z";
    const response = await POST(
      buildRequest(
        WEBHOOK_SECRET,
        { risk_category: "allowed", risk_score: 15 },
        { started_at: startedAt },
      ),
    );

    expect(response.status).toBe(200);
    // Three full attempts plus the minimal fallback create = 4 calls.
    expect(callRecordCreate).toHaveBeenCalledTimes(4);

    const fallbackData = callRecordCreate.mock.calls[3][0].data;
    expect(fallbackData).toMatchObject({
      seniorId: SENIOR_ID,
      callerNumber: CALLER,
      disposition: "recording_failure",
      screeningOutcome: "recording_failure",
    });
    // The fallback preserves the original start timestamp.
    expect(new Date(fallbackData.startedAt).toISOString()).toBe(startedAt);
  });

  it("marks the report available:false via upsert when create rejects, preserving the record (Req 8.6)", async () => {
    callReportCreate.mockRejectedValueOnce(new Error("report gen failed"));

    const response = await POST(
      buildRequest(WEBHOOK_SECRET, { risk_category: "known", risk_score: 5 }),
    );

    expect(response.status).toBe(200);
    // The Call_Record is still created (not rolled back).
    expect(callRecordCreate).toHaveBeenCalledTimes(1);

    // Report falls back to an unavailable upsert against the same record.
    expect(callReportUpsert).toHaveBeenCalledTimes(1);
    const upsertArg = callReportUpsert.mock.calls[0][0];
    expect(upsertArg.where).toEqual({ callRecordId: "cr-1" });
    expect(upsertArg.update).toEqual({ available: false });
    expect(upsertArg.create).toMatchObject({ callRecordId: "cr-1", available: false });

    await expectNoSwml(response);
  });
});

describe("POST /api/telephony/report, real post_prompt body", () => {
  /** Body shaped like SignalWire's `post_conversation` callback. */
  const realBody = (parsed: Record<string, unknown>) => ({
    action: "post_conversation",
    call_id: "inbound-call-9",
    caller_id_number: CALLER,
    call_start_date: 1_760_000_000_000_000,
    post_prompt_data: { parsed: [parsed], raw: JSON.stringify(parsed) },
  });

  const send = (parsed: Record<string, unknown>) =>
    POST(
      new Request(
        `https://mabel.example.com/api/telephony/report?token=${WEBHOOK_SECRET}&senior=${SENIOR_ID}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(realBody(parsed)),
        },
      ),
    );

  it("stores a connected call", async () => {
    const response = await send({
      caller_name: "Dana",
      purpose: "dentist appointment",
      message: "none",
      outcome: "connected",
    });

    await expectNoSwml(response);
    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      seniorId: SENIOR_ID,
      callerNumber: CALLER,
      screeningOutcome: "connected",
      riskCategory: "Allowed",
      disposition: "connected",
    });
    expect(callRecordCreate.mock.calls[0][0].data.startedAt.toISOString()).toBe(
      new Date(1_760_000_000_000).toISOString(),
    );
    const report = callReportCreate.mock.calls[0][0].data;
    expect(report.statedPurpose).toBe("dentist appointment");
    expect(report.reasonText).toContain("Caller: Dana");
    expect(report.reasonText).not.toContain("Message:");
    expect(sessionUpdateMany).toHaveBeenCalledWith({
      where: { inboundCallId: "inbound-call-9", callRecordId: null },
      data: { callRecordId: "cr-1" },
    });
  });

  it("stores a message left by the caller", async () => {
    await send({
      caller_name: "Sam",
      purpose: "returning a call",
      message: "Please call me back at lunchtime.",
      outcome: "message",
    });

    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      screeningOutcome: "message",
      riskCategory: "Allowed",
      disposition: "not_forwarded",
    });
    const report = callReportCreate.mock.calls[0][0].data;
    expect(report.statedPurpose).toBe("returning a call");
    expect(report.reasonText).toContain("Message: Please call me back at lunchtime.");
    expect(report.reasonText).toContain("Outcome: message");
  });

  it.each([
    ["spam", "Spam"],
    ["fraud", "Fraud"],
  ])("stores a %s call as declined", async (outcome, category) => {
    await send({ caller_name: "none", purpose: "gift cards", message: "none", outcome });

    expect(callRecordCreate.mock.calls[0][0].data).toMatchObject({
      screeningOutcome: outcome,
      riskCategory: category,
      disposition: "declined",
    });
    expect(callReportCreate.mock.calls[0][0].data).toMatchObject({
      statedPurpose: "gift cards",
      riskCategory: category,
    });
  });

  it("still requires the token and a valid senior", async () => {
    const bad = await POST(
      new Request(`https://mabel.example.com/api/telephony/report?token=nope&senior=${SENIOR_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(realBody({ outcome: "connected" })),
      }),
    );
    expect(bad.status).toBe(403);

    seniorFindUnique.mockResolvedValue(null);
    const unknown = await send({ outcome: "connected" });
    expect(unknown.status).toBe(400);
    expect(callRecordCreate).not.toHaveBeenCalled();
  });
});

describe("POST /api/telephony/report, Call_Session link", () => {
  const SPAM = { risk_category: "spam", risk_score: 90 };

  it("links the unlinked Call_Session of the inbound call to the new Call_Record", async () => {
    const response = await POST(buildRequest(WEBHOOK_SECRET, SPAM, { call: "inbound-call-1" }));

    await expectNoSwml(response);
    expect(sessionUpdateMany).toHaveBeenCalledTimes(1);
    expect(sessionUpdateMany).toHaveBeenCalledWith({
      where: { inboundCallId: "inbound-call-1", callRecordId: null },
      data: { callRecordId: "cr-1" },
    });
  });

  it("still succeeds when no session matches", async () => {
    sessionUpdateMany.mockResolvedValue({ count: 0 });

    const response = await POST(buildRequest(WEBHOOK_SECRET, SPAM, { call: "inbound-call-1" }));

    await expectNoSwml(response);
    expect(callRecordCreate).toHaveBeenCalledTimes(1);
  });

  it("still succeeds when the link update throws", async () => {
    sessionUpdateMany.mockRejectedValue(new Error("db down"));

    const response = await POST(buildRequest(WEBHOOK_SECRET, SPAM, { call: "inbound-call-1" }));

    await expectNoSwml(response);
  });

  it("skips the link when the call parameter is absent", async () => {
    const response = await POST(buildRequest(WEBHOOK_SECRET, SPAM));

    await expectNoSwml(response);
    expect(sessionUpdateMany).not.toHaveBeenCalled();
  });
});
