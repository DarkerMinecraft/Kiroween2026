import { beforeEach, describe, expect, it, vi } from "vitest";

// Preservation (senior-login-after-password-reset-fix, Req 3.8): with no
// session or no role profile, resolvePostAuthPath returns /login AND clears a
// stale scs_role hint. auth.property.test.ts covers the return value only.
// All values are fake.

const { authMock, prismaMock, cookieStore } = vi.hoisted(() => ({
  authMock: { api: { getSession: vi.fn() } },
  prismaMock: {
    caregiverProfile: { findUnique: vi.fn() },
    seniorProfile: { findUnique: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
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

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => cookieStore,
}));

import { resolvePostAuthPath } from "./auth";

beforeEach(() => {
  vi.clearAllMocks();
  cookieStore.values.clear();
  cookieStore.values.set("scs_role", "caregiver");
  prismaMock.caregiverProfile.findUnique.mockResolvedValue(null);
  prismaMock.seniorProfile.findUnique.mockResolvedValue(null);
  prismaMock.partnerProfile.findUnique.mockResolvedValue(null);
});

describe("resolvePostAuthPath without a usable session or role", () => {
  it("returns /login and clears the hint when there is no session", async () => {
    authMock.api.getSession.mockResolvedValue(null);

    await expect(resolvePostAuthPath()).resolves.toBe("/login");
    expect(cookieStore.values.has("scs_role")).toBe(false);
  });

  it("returns /login and clears the hint when the account has no role profile", async () => {
    authMock.api.getSession.mockResolvedValue({
      user: { id: "u_norole", email: "norole@example.test" },
      session: { id: "s_1" },
    });

    await expect(resolvePostAuthPath()).resolves.toBe("/login");
    expect(cookieStore.values.has("scs_role")).toBe(false);
  });
});
