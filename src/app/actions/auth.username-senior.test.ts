import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Task 3.7: Seniors created with only a username, and the reserved
// placeholder-email domain. All values are fake.

const { authMock, ctxMock, prismaMock } = vi.hoisted(() => ({
  // Better Auth internal context used by the no-session Senior account path.
  ctxMock: {
    password: { hash: vi.fn() },
    internalAdapter: { createUser: vi.fn(), linkAccount: vi.fn() },
  },
  authMock: { api: { signUpEmail: vi.fn(), getSession: vi.fn() }, $context: null as unknown },
  prismaMock: {
    user: { findUnique: vi.fn(), delete: vi.fn() },
    caregiverProfile: { create: vi.fn() },
    seniorProfile: { create: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    partnerProfile: { create: vi.fn() },
    careLink: { count: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

authMock.$context = Promise.resolve(ctxMock);
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn(), delete: vi.fn() }),
}));

import { createSeniorProfile, registerAccount } from "./auth";

const base = { name: "Margaret", password: "a-good-password" };

beforeEach(() => {
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_1" });
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock));
  authMock.api.signUpEmail.mockResolvedValue({ user: { id: "u_1" } });
  ctxMock.password.hash.mockResolvedValue("hashed");
  ctxMock.internalAdapter.linkAccount.mockResolvedValue({});
  ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_1" });
});

afterEach(() => vi.clearAllMocks());

describe("createSeniorProfile with only a username", () => {
  it("creates the account with a placeholder email and the lowercased username", async () => {
    const result = await createSeniorProfile({ ...base, username: " Margaret_H " });

    expect(result).toEqual({ ok: true, profileId: "sen_1" });
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
      where: { username: "margaret_h" },
      select: { id: true },
    });
    expect(ctxMock.internalAdapter.createUser).toHaveBeenCalledWith(
      {
        name: "Margaret",
        email: "margaret_h@senior.mabel.invalid",
        emailVerified: false,
        username: "margaret_h",
      },
      { method: "email-password" },
    );
    expect(prismaMock.seniorProfile.create).toHaveBeenCalledTimes(1);
  });

  it("stores both when an email and a username are given", async () => {
    const result = await createSeniorProfile({
      ...base,
      email: "Margaret@Example.com",
      username: "margaret_h",
    });

    expect(result.ok).toBe(true);
    expect(ctxMock.internalAdapter.createUser).toHaveBeenCalledWith(
      {
        name: "Margaret",
        email: "margaret@example.com",
        emailVerified: false,
        username: "margaret_h",
      },
      { method: "email-password" },
    );
  });

  it("requires an email or a username, and writes nothing", async () => {
    const result = await createSeniorProfile({ ...base, email: " " });

    expect(result).toMatchObject({ ok: false, field: "email" });
    expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
  });

  it.each(["ab", "x".repeat(31), "has space", "with@at", "Ãœser_name"])(
    "rejects malformed username %j with field 'username' and no rows",
    async (username) => {
      const result = await createSeniorProfile({ ...base, username });

      expect(result).toMatchObject({ ok: false, field: "username" });
      expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
      expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
    },
  );

  it("rejects a taken username case-insensitively with no rows", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: "existing" });

    const result = await createSeniorProfile({ ...base, username: "MARGARET_H" });

    expect(result).toEqual({
      ok: false,
      field: "username",
      message: expect.stringContaining("taken"),
    });
    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
      where: { username: "margaret_h" },
      select: { id: true },
    });
    expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
    expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
  });

  it("rejects a typed placeholder-domain email in the Senior form", async () => {
    const result = await createSeniorProfile({
      ...base,
      email: "someone@senior.mabel.invalid",
    });

    expect(result).toMatchObject({ ok: false, field: "email" });
    expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
  });

  it("removes the orphan account when the profile write fails", async () => {
    prismaMock.seniorProfile.create.mockRejectedValue(new Error("db down"));

    const result = await createSeniorProfile({ ...base, username: "margaret_h" });

    expect(result).toMatchObject({ ok: false, field: "form" });
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "u_1" } });
  });
});

describe("public sign-up rejects placeholder-domain emails", () => {
  it.each(["caregiver", "partner"])(
    "rejects a %s sign-up with a placeholder email and writes nothing",
    async (role) => {
      const result = await registerAccount({
        ...base,
        role,
        phoneNumber: "(415) 555-0123",
        email: "Margaret_H@Senior.Mabel.Invalid",
      });

      expect(result).toMatchObject({ ok: false, field: "email" });
      expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
      expect(authMock.api.signUpEmail).not.toHaveBeenCalled();
      expect(prismaMock.caregiverProfile.create).not.toHaveBeenCalled();
      expect(prismaMock.partnerProfile.create).not.toHaveBeenCalled();
    },
  );
});
