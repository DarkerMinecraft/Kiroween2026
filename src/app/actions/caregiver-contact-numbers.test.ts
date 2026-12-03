import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for the Caregiver_Contact_Number actions.
// Validates: Requirements 13.1, 7.2

const caregiverFindUnique = vi.fn();
const numberFindMany = vi.fn();
const numberFindFirst = vi.fn();
const numberCreate = vi.fn();
const numberUpdate = vi.fn();
const numberUpdateMany = vi.fn();
const linkFindMany = vi.fn();

vi.mock("@/lib/prisma", () => {
  const numbers = {
    findMany: (...a: unknown[]) => numberFindMany(...a),
    findFirst: (...a: unknown[]) => numberFindFirst(...a),
    create: (...a: unknown[]) => numberCreate(...a),
    update: (...a: unknown[]) => numberUpdate(...a),
    updateMany: (...a: unknown[]) => numberUpdateMany(...a),
  };
  const tx = {
    caregiverContactNumber: numbers,
    careLink: { findMany: (...a: unknown[]) => linkFindMany(...a) },
  };
  return {
    prisma: {
      caregiverProfile: { findUnique: (...a: unknown[]) => caregiverFindUnique(...a) },
      caregiverContactNumber: numbers,
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

const syncFamilyContact = vi.fn();
vi.mock("@/lib/caregiver-family-contact", () => ({
  syncCaregiverFamilyContact: (...a: unknown[]) => syncFamilyContact(...a),
}));

const { saveCaregiverContactNumber, setPrimaryCaregiverContactNumber } = await import(
  "./caregiver-contact-numbers"
);

beforeEach(() => {
  vi.clearAllMocks();
  caregiverFindUnique.mockResolvedValue({ id: "cg-1" });
  linkFindMany.mockResolvedValue([]);
});

describe("saveCaregiverContactNumber", () => {
  it("saves a normalized number and marks the first one primary", async () => {
    numberFindMany.mockResolvedValue([]);
    numberCreate.mockResolvedValue({ id: "num-1" });

    const result = await saveCaregiverContactNumber({
      caregiverUserId: "user-1",
      phoneNumber: "(512) 555-0123",
      label: " Mobile ",
    });

    expect(result).toEqual({ ok: true, data: { id: "num-1" } });
    expect(numberCreate.mock.calls[0][0].data).toEqual({
      caregiverId: "cg-1",
      e164Number: "+15125550123",
      label: "Mobile",
      isPrimary: true,
    });
  });

  it("returns unauthorized for a user without a caregiver profile", async () => {
    caregiverFindUnique.mockResolvedValue(null);

    const result = await saveCaregiverContactNumber({
      caregiverUserId: "user-2",
      phoneNumber: "(512) 555-0123",
    });

    expect(result).toMatchObject({ ok: false, code: "unauthorized" });
    expect(numberCreate).not.toHaveBeenCalled();
  });
});

describe("setPrimaryCaregiverContactNumber", () => {
  it("makes the caregiver's own number primary and clears the others", async () => {
    numberFindFirst.mockResolvedValue({ id: "num-1" });

    const result = await setPrimaryCaregiverContactNumber({
      caregiverUserId: "user-1",
      contactNumberId: "num-1",
    });

    expect(result).toEqual({ ok: true });
    expect(numberFindFirst.mock.calls[0][0].where).toEqual({ id: "num-1", caregiverId: "cg-1" });
    expect(numberUpdate).toHaveBeenCalledWith({ where: { id: "num-1" }, data: { isPrimary: true } });
  });

  it("returns not_found for another caregiver's number and changes nothing", async () => {
    numberFindFirst.mockResolvedValue(null);

    const result = await setPrimaryCaregiverContactNumber({
      caregiverUserId: "user-1",
      contactNumberId: "someone-elses",
    });

    expect(result).toMatchObject({ ok: false, code: "not_found" });
    expect(numberUpdateMany).not.toHaveBeenCalled();
    expect(numberUpdate).not.toHaveBeenCalled();
  });
});

describe("family-contact sync on primary changes", () => {
  it("adds the new primary number to every active linked senior only", async () => {
    numberFindFirst.mockResolvedValue({ id: "num-2" });
    linkFindMany.mockResolvedValue([{ seniorId: "sen-1" }, { seniorId: "sen-2" }]);

    await setPrimaryCaregiverContactNumber({ caregiverUserId: "user-1", contactNumberId: "num-2" });

    // Inactive links are excluded by the query itself.
    expect(linkFindMany.mock.calls[0][0].where).toEqual({ caregiverId: "cg-1", active: true });
    expect(syncFamilyContact.mock.calls.map((c) => c[1])).toEqual([
      { caregiverId: "cg-1", seniorId: "sen-1" },
      { caregiverId: "cg-1", seniorId: "sen-2" },
    ]);
  });

  it("syncs linked seniors when the first (primary) number is saved", async () => {
    numberFindMany.mockResolvedValue([]);
    numberCreate.mockResolvedValue({ id: "num-1" });
    linkFindMany.mockResolvedValue([{ seniorId: "sen-1" }]);

    await saveCaregiverContactNumber({ caregiverUserId: "user-1", phoneNumber: "(512) 555-0123" });

    expect(syncFamilyContact).toHaveBeenCalledTimes(1);
  });

  it("does not sync when a non-primary number is saved", async () => {
    numberFindMany.mockResolvedValue([{ e164Number: "+15125550999" }]);
    numberCreate.mockResolvedValue({ id: "num-2" });

    await saveCaregiverContactNumber({ caregiverUserId: "user-1", phoneNumber: "(512) 555-0123" });

    expect(syncFamilyContact).not.toHaveBeenCalled();
  });
});
