import { afterEach, describe, expect, it, vi } from "vitest";

// Unit tests for `ensureCaregiverRole`, the first-visit backfill that gives a
// role-less account a CaregiverProfile without touching Senior/Partner users.

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    caregiverProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    seniorProfile: { findUnique: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { ensureCaregiverRole } from "./authz";

/** Sets which profile rows exist for the account under test. */
const setRows = (rows: {
  caregiver?: boolean;
  senior?: boolean;
  partner?: boolean;
}) => {
  prismaMock.caregiverProfile.findUnique.mockResolvedValue(
    rows.caregiver ? { id: "cg" } : null,
  );
  prismaMock.seniorProfile.findUnique.mockResolvedValue(
    rows.senior ? { id: "sn" } : null,
  );
  prismaMock.partnerProfile.findUnique.mockResolvedValue(
    rows.partner ? { id: "pt" } : null,
  );
  prismaMock.caregiverProfile.upsert.mockResolvedValue({ id: "cg_new" });
};

afterEach(() => vi.clearAllMocks());

describe("ensureCaregiverRole", () => {
  it("creates a CaregiverProfile for a role-less user", async () => {
    setRows({});

    await expect(ensureCaregiverRole("u_new")).resolves.toBe("caregiver");
    expect(prismaMock.caregiverProfile.upsert).toHaveBeenCalledWith({
      where: { userId: "u_new" },
      update: {},
      create: { userId: "u_new" },
    });
  });

  it("does nothing for an existing caregiver", async () => {
    setRows({ caregiver: true });

    await expect(ensureCaregiverRole("u_cg")).resolves.toBe("caregiver");
    expect(prismaMock.caregiverProfile.upsert).not.toHaveBeenCalled();
  });

  it("never creates a CaregiverProfile for a Senior", async () => {
    setRows({ senior: true });

    await expect(ensureCaregiverRole("u_sen")).resolves.toBe("senior");
    expect(prismaMock.caregiverProfile.upsert).not.toHaveBeenCalled();
  });

  it("never creates a CaregiverProfile for a Partner", async () => {
    setRows({ partner: true });

    await expect(ensureCaregiverRole("u_pt")).resolves.toBe("partner");
    expect(prismaMock.caregiverProfile.upsert).not.toHaveBeenCalled();
  });

  it("is idempotent: repeated calls upsert on the same userId", async () => {
    setRows({});
    await ensureCaregiverRole("u_new");
    await ensureCaregiverRole("u_new");

    for (const [arg] of prismaMock.caregiverProfile.upsert.mock.calls)
      expect(arg.where).toEqual({ userId: "u_new" });
  });
});
