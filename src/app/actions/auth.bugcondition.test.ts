import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Bug condition exploration (task 1): sign-up landing and username-only Senior.
// Encodes EXPECTED behavior; the Senior test is meant to FAIL on unfixed code.
// The sign-up landing test may pass on unfixed code (records the hypothesis).
// Feature: role-based-auth-routing-fix. All values are fake.

const { authMock, ctxMock, prismaMock, cookieStore } = vi.hoisted(() => ({
  // Better Auth internal context used by the no-session Senior account path.
  ctxMock: {
    password: { hash: vi.fn() },
    internalAdapter: { createUser: vi.fn(), linkAccount: vi.fn() },
  },
  authMock: { api: { signUpEmail: vi.fn(), getSession: vi.fn() }, $context: null as unknown },
  prismaMock: {
    user: { findUnique: vi.fn(), delete: vi.fn() },
    caregiverProfile: { create: vi.fn(), findUnique: vi.fn() },
    seniorProfile: { create: vi.fn(), findUnique: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
    careLink: { count: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
  cookieStore: {
    values: new Map<string, string>(),
    get(name: string) {
      const value = this.values.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set(name: string, value: string) {
      this.values.set(name, value);
    },
    delete(name: string) {
      this.values.delete(name);
    },
  },
}));

authMock.$context = Promise.resolve(ctxMock);
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => cookieStore,
}));

import { createSeniorProfile, resolvePostAuthPath } from "./auth";

beforeEach(() => {
  cookieStore.values.clear();
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_1" });
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock));
  authMock.api.signUpEmail.mockResolvedValue({ user: { id: "u_sen" } });
  ctxMock.password.hash.mockResolvedValue("hashed");
  ctxMock.internalAdapter.linkAccount.mockResolvedValue({});
  ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_sen" });
});

afterEach(() => vi.clearAllMocks());

describe("sign-up landing with a stale hint (Req 1.1, 1.4)", () => {
  it("a fresh Caregiver with a stale 'senior' hint lands on /caregiver and the hint is rewritten", async () => {
    cookieStore.values.set("scs_role", "senior");
    authMock.api.getSession.mockResolvedValue({ user: { id: "u_cg" } });
    prismaMock.caregiverProfile.findUnique.mockResolvedValue({ id: "cg" });
    prismaMock.seniorProfile.findUnique.mockResolvedValue(null);
    prismaMock.partnerProfile.findUnique.mockResolvedValue(null);

    await expect(resolvePostAuthPath()).resolves.toBe("/caregiver");
    expect(cookieStore.values.get("scs_role")).toBe("caregiver");
  });
});

describe("username-only Senior (Req 1.7)", () => {
  it("createSeniorProfile succeeds with a username and no email", async () => {
    const result = await createSeniorProfile({
      username: "margaret_h",
      password: "a-good-password",
      name: "Margaret H",
    } as unknown as Parameters<typeof createSeniorProfile>[0]);

    // Unfixed: { ok: false, field: "email", message: "Email is required" }
    expect(result).toEqual({ ok: true, profileId: "sen_1" });
  });
});
