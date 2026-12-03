import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, syncMock } = vi.hoisted(() => {
  const prismaMock = {
    careLink: { findMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn("tx")),
    $disconnect: vi.fn(),
  };
  return { prismaMock, syncMock: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/caregiver-family-contact", () => ({ syncCaregiverFamilyContact: syncMock }));

import { backfillCaregiverContacts } from "./backfill-caregiver-contacts";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("backfillCaregiverContacts", () => {
  it("syncs every active link in its own transaction and counts the outcomes", async () => {
    prismaMock.careLink.findMany.mockResolvedValue([
      { caregiverId: "cg-1", seniorId: "sen-1" },
      { caregiverId: "cg-1", seniorId: "sen-2" },
      { caregiverId: "cg-2", seniorId: "sen-1" },
    ]);
    syncMock
      .mockResolvedValueOnce({ action: "created" })
      .mockResolvedValueOnce({ action: "updated" })
      .mockResolvedValueOnce({ action: "skipped" });

    const summary = await backfillCaregiverContacts();

    expect(prismaMock.careLink.findMany.mock.calls[0][0].where).toEqual({ active: true });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(3);
    expect(syncMock).toHaveBeenCalledWith("tx", { caregiverId: "cg-2", seniorId: "sen-1" });
    expect(summary).toEqual({ links: 3, created: 1, updated: 1, skipped: 1 });
  });

  it("propagates a failure so the script exits non-zero", async () => {
    prismaMock.careLink.findMany.mockResolvedValue([{ caregiverId: "cg-1", seniorId: "sen-1" }]);
    syncMock.mockRejectedValue(new Error("db down"));

    await expect(backfillCaregiverContacts()).rejects.toThrow("db down");
  });
});
