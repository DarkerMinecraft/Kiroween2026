import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// registerAccount (task 3.5): role validation happens before any write, and a
// Partner sign-up creates a PartnerProfile. All values are fake.

const { authMock, prismaMock } = vi.hoisted(() => ({
  authMock: { api: { signUpEmail: vi.fn(), getSession: vi.fn() } },
  prismaMock: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
    caregiverProfile: { create: vi.fn() },
    seniorProfile: { create: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    partnerProfile: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/verification-service", () => ({
  issueEmailVerification: vi.fn(async () => ({ ok: true })),
  createPhoneVerificationForUser: vi.fn(async () => ({ ok: true, pending: true })),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn(), delete: vi.fn() }),
}));

import { LEGAL_LAST_UPDATED } from "@/lib/legal";
import { registerAccount } from "./auth";

const base = {
  name: "Pat Partner",
  email: "pat@example.com",
  password: "a-good-password",
  phoneNumber: "(415) 555-0123",
};

const expectNoWrites = () => {
  expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
  expect(authMock.api.signUpEmail).not.toHaveBeenCalled();
  expect(prismaMock.caregiverProfile.create).not.toHaveBeenCalled();
  expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
  expect(prismaMock.partnerProfile.create).not.toHaveBeenCalled();
};

beforeEach(() => {
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.user.update.mockResolvedValue({});
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock));
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.caregiverProfile.create.mockResolvedValue({ id: "cg_1" });
  prismaMock.partnerProfile.create.mockResolvedValue({ id: "pt_1" });
  authMock.api.signUpEmail.mockResolvedValue({ user: { id: "u_1" } });
});

afterEach(() => vi.clearAllMocks());

describe("registerAccount role validation", () => {
  it.each(["senior", "admin", "", "Caregiver", "constructor"])(
    "rejects role %j with field 'role' before any write",
    async (role) => {
      const result = await registerAccount({ ...base, role });

      expect(result).toEqual({
        ok: false,
        field: "role",
        message: expect.any(String),
      });
      expectNoWrites();
    },
  );

  it("rejects a missing role value before any write", async () => {
    const result = await registerAccount({
      ...base,
      role: undefined as unknown as string,
    });

    expect(result.ok).toBe(false);
    expectNoWrites();
  });
});

describe("registerAccount partner", () => {
  it("creates exactly one PartnerProfile and no caregiver profile", async () => {
    const result = await registerAccount({ ...base, role: "partner" });

    expect(result).toEqual({ ok: true });
    expect(prismaMock.partnerProfile.create).toHaveBeenCalledExactlyOnceWith({
      data: { userId: "u_1" },
    });
    expect(prismaMock.caregiverProfile.create).not.toHaveBeenCalled();
  });

  it("requires a valid phone number for a partner and stores it without a contact number row", async () => {
    const bad = await registerAccount({ ...base, role: "partner", phoneNumber: "not a phone" });
    expect(bad).toEqual({ ok: false, field: "phoneNumber", message: "Enter a valid phone number" });

    const result = await registerAccount({ ...base, role: "partner" });
    expect(result).toEqual({ ok: true });
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "u_1" },
      data: { verificationPhoneNumber: "+14155550123", phoneVerified: false },
    });
    expect(prismaMock.caregiverProfile.create).not.toHaveBeenCalled();
  });

  it("removes the orphaned account when the partner profile write fails", async () => {
    prismaMock.partnerProfile.create.mockRejectedValue(new Error("db down"));

    const result = await registerAccount({ ...base, role: "partner" });

    expect(result).toEqual({
      ok: false,
      field: "form",
      message: expect.any(String),
    });
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "u_1" } });
  });
});

describe("registerAccount caregiver", () => {
  it("creates a CaregiverProfile and no PartnerProfile", async () => {
    const result = await registerAccount({ ...base, role: "caregiver" });

    expect(result).toEqual({ ok: true });
    expect(prismaMock.caregiverProfile.create).toHaveBeenCalledOnce();
    expect(prismaMock.partnerProfile.create).not.toHaveBeenCalled();
  });

  it("records acceptance of the live Legal_Version in the profile transaction", async () => {
    await registerAccount({ ...base, role: "caregiver" });

    expect(prismaMock.acceptanceRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "u_1",
        legalVersion: LEGAL_LAST_UPDATED,
        documentSet: "terms_and_privacy",
      }),
    });
  });

  it("rolls back with the generic message when the acceptance write fails", async () => {
    prismaMock.acceptanceRecord.create.mockRejectedValue(new Error("db down"));

    const result = await registerAccount({ ...base, role: "caregiver" });

    expect(result).toMatchObject({ ok: false, field: "form" });
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "u_1" } });
  });
});

describe("registerAccount while sign-ups are closed", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["false", "", "TRUE", "1"])(
    "refuses every role before any write when NEXT_PUBLIC_SIGNUPS_OPEN=%j",
    async (value) => {
      vi.stubEnv("NEXT_PUBLIC_SIGNUPS_OPEN", value);

      for (const role of ["caregiver", "partner"]) {
        const result = await registerAccount({ ...base, role });
        expect(result).toEqual({
          ok: false,
          field: "form",
          message: "We're not accepting new accounts right now.",
        });
      }
      expectNoWrites();
      expect(prismaMock.user.findFirst).not.toHaveBeenCalled();
    },
  );
});
