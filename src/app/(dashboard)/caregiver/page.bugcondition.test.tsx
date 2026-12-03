import { afterEach, describe, expect, it, vi } from "vitest";

// Bug condition exploration (task 1): opening /caregiver must never grant a
// role. A role-less account must not receive a CaregiverProfile on render.
// Regression guard: render goes through requireRole, which only reads.
// Feature: role-based-auth-routing-fix. All values are fake.

const { prismaMock, authMock } = vi.hoisted(() => ({
  prismaMock: {
    caregiverProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    seniorProfile: { findUnique: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
  },
  authMock: { api: { getSession: vi.fn(), signOut: vi.fn() } },
}));

vi.mock("@/components/dashboard/acceptance-banner", () => ({ AcceptanceBanner: () => null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/dashboard/caregiver", () => ({
  loadLinkedSeniors: async () => [],
  loadLinkedSeniorStatuses: async () => ({}),
  loadSeniorDetail: async () => null,
}));
vi.mock("@/components/dashboard/known-contacts-manager", () => ({
  KnownContactsManager: () => null,
}));
vi.mock("@/components/dashboard/blocked-numbers-manager", () => ({
  BlockedNumbersManager: () => null,
}));
vi.mock("@/components/dashboard/local-time", () => ({ LocalTime: () => null }));
vi.mock("./_components/add-senior-form", () => ({ AddSeniorForm: () => null }));
vi.mock("./_components/consent-subscription-controls", () => ({
  ConsentSubscriptionControls: () => null,
}));
vi.mock("./_components/contact-numbers-manager", () => ({
  ContactNumbersManager: () => null,
}));
vi.mock("./_components/personal-number-form", () => ({
  PersonalNumberForm: () => null,
}));
vi.mock("./_components/protection-number-controls", () => ({
  ProtectionNumberControls: () => null,
}));
vi.mock("./_components/status-badge", () => ({ StatusBadge: () => null }));

import CaregiverDashboardPage from "./page";

afterEach(() => vi.clearAllMocks());

describe("role-less account opening /caregiver (Req 1.4, 1.5)", () => {
  it("does not create a CaregiverProfile during render", async () => {
    authMock.api.getSession.mockResolvedValue({ user: { id: "u_roleless" } });
    prismaMock.caregiverProfile.findUnique.mockResolvedValue(null);
    prismaMock.seniorProfile.findUnique.mockResolvedValue(null);
    prismaMock.partnerProfile.findUnique.mockResolvedValue(null);
    prismaMock.caregiverProfile.upsert.mockResolvedValue({ id: "cg_new" });

    await Promise.resolve(
      CaregiverDashboardPage({
        searchParams: Promise.resolve({}),
        params: Promise.resolve({}),
      } as never),
    ).catch(() => undefined);

    expect(prismaMock.caregiverProfile.upsert).not.toHaveBeenCalled();
  });

  it("sends a Senior who opens /caregiver to /post-auth, not to /", async () => {
    authMock.api.getSession.mockResolvedValue({ user: { id: "u_sen" } });
    prismaMock.caregiverProfile.findUnique.mockResolvedValue(null);
    prismaMock.seniorProfile.findUnique.mockResolvedValue({ id: "sen" });
    prismaMock.partnerProfile.findUnique.mockResolvedValue(null);

    // Unfixed: rejects with "redirect:/".
    await expect(
      CaregiverDashboardPage({
        searchParams: Promise.resolve({}),
        params: Promise.resolve({}),
      } as never),
    ).rejects.toThrow("redirect:/post-auth");
  });
});
