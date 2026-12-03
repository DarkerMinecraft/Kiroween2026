import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  findAvailableSeatId: vi.fn(),
  assignSeatToSenior: vi.fn(),
  createSeniorProfile: vi.fn(),
  schedule: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: m.getSession } } }));
vi.mock("@/lib/authz", () => ({ AuthorizationError: class extends Error {}, assertCareLink: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/billing-seats", () => ({
  findAvailableSeatId: m.findAvailableSeatId,
  assignSeatToSenior: m.assignSeatToSenior,
}));
vi.mock("@/lib/checkout", () => ({ startFamilyCheckout: vi.fn() }));
vi.mock("@/lib/schedule-provisioning", () => ({ scheduleAutomaticProvisioning: m.schedule }));
vi.mock("@/app/actions/care-links", () => ({
  createSeniorProfile: m.createSeniorProfile,
  removeCareLink: vi.fn(),
}));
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

import { addSenior } from "./actions";

const input = { name: "Test Senior", email: "senior@example.com", password: "fake-password", personalNumber: "+15550100" };

describe("addSenior automatic provisioning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getSession.mockResolvedValue({ user: { id: "cg1" } });
    m.findAvailableSeatId.mockResolvedValue("seat1");
    m.createSeniorProfile.mockResolvedValue({ ok: true, seniorId: "s1" });
    m.assignSeatToSenior.mockResolvedValue(true);
  });

  it("schedules provisioning with the caregiver and senior ids", async () => {
    const result = await addSenior(input);
    expect(result).toEqual({ ok: true, seniorId: "s1" });
    expect(m.schedule).toHaveBeenCalledExactlyOnceWith({ caregiverUserId: "cg1", seniorId: "s1" });
  });

  it("does not schedule when the seat was taken concurrently", async () => {
    m.assignSeatToSenior.mockResolvedValue(false);
    const result = await addSenior(input);
    expect(result.ok).toBe(true);
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("does not schedule when senior creation fails", async () => {
    m.createSeniorProfile.mockResolvedValue({ ok: false, code: "invalid", message: "bad" });
    const result = await addSenior(input);
    expect(result.ok).toBe(false);
    expect(m.assignSeatToSenior).not.toHaveBeenCalled();
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("does not schedule without an available seat", async () => {
    m.findAvailableSeatId.mockResolvedValue(null);
    const result = await addSenior(input);
    expect(result.code).toBe("payment_required");
    expect(m.schedule).not.toHaveBeenCalled();
  });
});
