import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSeniorUnavailableSwml } from "@/lib/swml";

// Tests for `/api/telephony/unreachable` (task 3.4). Prisma is mocked; the
// webhook token check and SWML builder run for real.
//
// Validates: Requirements 3.2, 3.4, 8.4, 10.1

const SECRET = "unreachable-test-secret";

const updateMany = vi.fn();
const logError = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: { callRecord: { updateMany: (...a: unknown[]) => updateMany(...a) } },
}));
vi.mock("@/lib/log-redaction", () => ({ logError: (...a: unknown[]) => logError(...a) }));

import { POST } from "./route";

const call = (query: string) =>
  POST(
    new NextRequest(`https://example.test/api/telephony/unreachable?${query}`, {
      method: "POST",
      body: "",
    }),
  );

const expectNotice = async (response: Response) => {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toEqual(buildSeniorUnavailableSwml());
};

describe("POST /api/telephony/unreachable", () => {
  beforeEach(() => {
    process.env.TELEPHONY_WEBHOOK_SECRET = SECRET;
    updateMany.mockReset();
    updateMany.mockResolvedValue({ count: 1 });
    logError.mockReset();
  });

  afterEach(() => {
    delete process.env.TELEPHONY_WEBHOOK_SECRET;
  });

  it("returns 401 without a valid token and touches nothing", async () => {
    expect((await call("record=rec-1")).status).toBe(401);
    expect((await call("record=rec-1&token=wrong")).status).toBe(401);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("updates only a connected known_contact record to senior_no_answer/declined", async () => {
    await expectNotice(await call(`record=rec-1&token=${SECRET}`));

    expect(updateMany).toHaveBeenCalledTimes(1);
    const args = updateMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(args.where).toEqual({
      id: "rec-1",
      disposition: "connected",
      screeningOutcome: "known_contact",
    });
    expect(args.data).toMatchObject({
      screeningOutcome: "senior_no_answer",
      disposition: "declined",
    });
    expect(args.data.endedAt).toBeInstanceOf(Date);
  });

  it("is harmless when fetched repeatedly (second update matches nothing)", async () => {
    updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    await expectNotice(await call(`record=rec-1&token=${SECRET}`));
    await expectNotice(await call(`record=rec-1&token=${SECRET}`));

    expect(logError).not.toHaveBeenCalled();
    expect(updateMany.mock.calls[1][0].where).toMatchObject({
      disposition: "connected",
      screeningOutcome: "known_contact",
    });
  });

  it("returns the notice without updating when the record id is missing", async () => {
    await expectNotice(await call(`token=${SECRET}`));
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("returns the notice and logs when the database fails", async () => {
    updateMany.mockRejectedValue(new Error("db down"));

    await expectNotice(await call(`record=rec-1&token=${SECRET}`));

    expect(logError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(SECRET);
  });
});
