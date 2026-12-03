import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  class AuthorizationError extends Error {}
  return {
    AuthorizationError,
    getSession: vi.fn(),
    assertCareLink: vi.fn(),
    findUnique: vi.fn(),
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: m.getSession } } }));
vi.mock("@/lib/authz", () => ({
  AuthorizationError: m.AuthorizationError,
  assertCareLink: m.assertCareLink,
}));
vi.mock("@/lib/prisma", () => ({ prisma: { protectionNumber: { findUnique: m.findUnique } } }));
vi.mock("@/lib/billing-seats", () => ({ findAvailableSeatId: vi.fn(), assignSeatToSenior: vi.fn() }));
vi.mock("@/lib/checkout", () => ({ startFamilyCheckout: vi.fn() }));
vi.mock("@/lib/schedule-provisioning", () => ({ scheduleAutomaticProvisioning: vi.fn() }));
vi.mock("@/app/actions/care-links", () => ({ createSeniorProfile: vi.fn(), removeCareLink: vi.fn() }));
vi.mock("@/app/actions/personal-number", () => ({ savePersonalNumber: vi.fn() }));
vi.mock("@/app/actions/provisioning", () => ({ provisionProtectionNumber: vi.fn(), releaseProtectionNumber: vi.fn() }));
vi.mock("@/app/actions/test-call", () => ({ sendTestCall: vi.fn() }));
vi.mock("@/app/actions/test-alert", () => ({ sendTestAlert: vi.fn() }));
vi.mock("@/app/actions/consent", () => ({ submitConsent: vi.fn(), withdrawConsent: vi.fn() }));
vi.mock("@/app/actions/family-billing", () => ({ subscribeFamilyPlan: vi.fn(), cancelFamilyPlan: vi.fn() }));
vi.mock("@/app/actions/caregiver-contact-numbers", () => ({
  saveCaregiverContactNumber: vi.fn(),
  setPrimaryCaregiverContactNumber: vi.fn(),
  removeCaregiverContactNumber: vi.fn(),
}));
vi.mock("@/app/actions/known-contacts", () => ({
  addKnownContact: vi.fn(),
  removeKnownContact: vi.fn(),
  setFamilyContact: vi.fn(),
  setPrimaryContact: vi.fn(),
}));
vi.mock("@/app/actions/blocked-numbers", () => ({ addBlockedNumber: vi.fn(), removeBlockedNumber: vi.fn() }));

import { getProvisioningState } from "./actions";

const ago = (ms: number) => new Date(Date.now() - ms);
const MIN = 60 * 1000;

describe("getProvisioningState", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getSession.mockResolvedValue({ user: { id: "cg1" } });
    m.assertCareLink.mockResolvedValue(undefined);
  });

  it("returns unauthorized without a session and never queries", async () => {
    m.getSession.mockResolvedValue(null);
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: false, code: "unauthorized" });
    expect(m.findUnique).not.toHaveBeenCalled();
  });

  it("returns unauthorized when the caregiver is not linked", async () => {
    m.assertCareLink.mockRejectedValue(new m.AuthorizationError("no link"));
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: false, code: "unauthorized" });
    expect(m.findUnique).not.toHaveBeenCalled();
  });

  it("returns none when there is no row", async () => {
    m.findUnique.mockResolvedValue(null);
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: true, provisioningState: "none" });
  });

  it("returns a fresh provisioning state unchanged", async () => {
    m.findUnique.mockResolvedValue({ provisioningState: "provisioning", updatedAt: ago(MIN) });
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: true, provisioningState: "provisioning" });
  });

  it("maps a stale provisioning row to failed", async () => {
    m.findUnique.mockResolvedValue({ provisioningState: "provisioning", updatedAt: ago(6 * MIN) });
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: true, provisioningState: "failed" });
  });

  it("passes active and failed through even when old", async () => {
    m.findUnique.mockResolvedValue({ provisioningState: "active", updatedAt: ago(60 * MIN) });
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: true, provisioningState: "active" });
    m.findUnique.mockResolvedValue({ provisioningState: "failed", updatedAt: ago(60 * MIN) });
    expect(await getProvisioningState({ seniorId: "s1" })).toEqual({ ok: true, provisioningState: "failed" });
  });
});
