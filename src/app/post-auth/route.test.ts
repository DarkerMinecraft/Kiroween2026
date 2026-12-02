import { afterEach, describe, expect, it, vi } from "vitest";

// A role-less account is signed out and sent to sign-in, and no profile is
// ever created for it. All values are fake.

const { prismaMock, authMock } = vi.hoisted(() => ({
  prismaMock: {
    caregiverProfile: { findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    seniorProfile: { findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    partnerProfile: { findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn() },
  },
  authMock: { api: { getSession: vi.fn(), signOut: vi.fn() } },
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { GET } from "./route";

afterEach(() => vi.clearAllMocks());

describe("/post-auth for a role-less account", () => {
  it("signs out, redirects to sign-in and creates no profile", async () => {
    authMock.api.getSession.mockResolvedValue({ user: { id: "u_roleless" } });
    prismaMock.caregiverProfile.findUnique.mockResolvedValue(null);
    prismaMock.seniorProfile.findUnique.mockResolvedValue(null);
    prismaMock.partnerProfile.findUnique.mockResolvedValue(null);

    const response = await GET(
      new Request("http://localhost/post-auth") as never,
    );

    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.headers.get("location")).toContain(
      "/login?error=no_role",
    );
    expect(authMock.api.signOut).toHaveBeenCalledOnce();
    for (const model of Object.values(prismaMock)) {
      expect(model.upsert).not.toHaveBeenCalled();
      expect(model.create).not.toHaveBeenCalled();
    }
  });
});
