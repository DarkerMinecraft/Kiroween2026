import { NextRequest } from "next/server";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

// Validates: Requirements 14.2, 14.8

const WEBHOOK_SECRET = "s3cr3t-webhook-token";

const sessionFindFirst = vi.fn();
const reportUpdateMany = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    callSession: { findFirst: (...args: unknown[]) => sessionFindFirst(...args) },
    callReport: { updateMany: (...args: unknown[]) => reportUpdateMany(...args) },
  },
}));

let POST: typeof import("./route").POST;

beforeEach(async () => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", WEBHOOK_SECRET);
  sessionFindFirst.mockReset();
  reportUpdateMany.mockReset();
  sessionFindFirst.mockResolvedValue({ callRecordId: "cr-1" });
  reportUpdateMany.mockResolvedValue({ count: 1 });
  ({ POST } = await import("./route"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const buildRequest = (body: unknown, token: string | null = WEBHOOK_SECRET): NextRequest => {
  const url = new URL("https://mabel.example.com/api/telephony/sidecar");
  if (token !== null) url.searchParams.set("token", token);
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
};

describe("POST /api/telephony/sidecar", () => {
  it("rejects a bad token with 401 and touches no data", async () => {
    const response = await POST(buildRequest({ call_id: "c1", conversation_summary: "x" }, "bad"));
    expect(response.status).toBe(401);
    expect(sessionFindFirst).not.toHaveBeenCalled();
  });

  it("stores a top-level conversation_summary on the matching CallReport", async () => {
    const response = await POST(
      buildRequest({ call_id: "call-1", conversation_summary: "The caller asked for gift cards." }),
    );
    expect(response.status).toBe(200);
    expect(sessionFindFirst.mock.calls[0][0].where.OR).toContainEqual({ inboundCallId: "call-1" });
    expect(reportUpdateMany).toHaveBeenCalledWith({
      where: { callRecordId: "cr-1" },
      data: { reasonText: "The caller asked for gift cards." },
    });
  });

  it("accepts a nested conversation_summary and channel_data.call_id", async () => {
    const response = await POST(
      buildRequest({
        channel_data: { call_id: "call-2" },
        data: { conversation_summary: "Nested summary." },
      }),
    );
    expect(response.status).toBe(200);
    expect(sessionFindFirst.mock.calls[0][0].where.OR).toContainEqual({ inboundCallId: "call-2" });
    expect(reportUpdateMany.mock.calls[0][0].data).toEqual({ reasonText: "Nested summary." });
  });

  it("returns 200 and stores nothing when no session matches", async () => {
    sessionFindFirst.mockResolvedValue(null);
    const response = await POST(buildRequest({ call_id: "nope", conversation_summary: "x" }));
    expect(response.status).toBe(200);
    expect(reportUpdateMany).not.toHaveBeenCalled();
  });

  it("ignores lifecycle events that carry a type", async () => {
    const response = await POST(
      buildRequest({ type: "final", call_id: "call-1", conversation_summary: "x" }),
    );
    expect(response.status).toBe(200);
    expect(sessionFindFirst).not.toHaveBeenCalled();
  });
});
