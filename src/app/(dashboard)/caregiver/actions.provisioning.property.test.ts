import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const m = vi.hoisted(() => {
  class AuthorizationError extends Error {}
  class TelephonyError extends Error {
    status?: number;
  }
  return {
    AuthorizationError,
    TelephonyError,
    getSession: vi.fn(),
    assertCareLink: vi.fn(),
    findAvailableSeatId: vi.fn(),
    assignSeatToSenior: vi.fn(),
    createSeniorProfile: vi.fn(),
    schedule: vi.fn(),
    pnFindUnique: vi.fn(),
    pnCreate: vi.fn(),
    pnUpdateMany: vi.fn(),
    pnUpsert: vi.fn(),
    pnDelete: vi.fn(),
    seniorFindUnique: vi.fn(),
    subFindFirst: vi.fn(),
    seniorUpdate: vi.fn(),
    transaction: vi.fn(),
    purchaseNumber: vi.fn(),
    configureInboundHandler: vi.fn(),
    releaseNumber: vi.fn(),
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: m.getSession } } }));
vi.mock("@/lib/authz", () => ({
  AuthorizationError: m.AuthorizationError,
  assertCareLink: m.assertCareLink,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    protectionNumber: {
      findUnique: m.pnFindUnique,
      create: m.pnCreate,
      updateMany: m.pnUpdateMany,
      upsert: m.pnUpsert,
      delete: m.pnDelete,
    },
    seniorProfile: { findUnique: m.seniorFindUnique, update: m.seniorUpdate },
    subscription: { findFirst: m.subFindFirst },
    $transaction: m.transaction,
  },
}));
vi.mock("@/lib/signalwire", () => ({
  TelephonyError: m.TelephonyError,
  purchaseNumber: m.purchaseNumber,
  configureInboundHandler: m.configureInboundHandler,
  releaseNumber: m.releaseNumber,
}));
vi.mock("@/lib/telephony-urls", () => ({ inboundHandlerUrl: () => "https://example.invalid/hook" }));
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

import { addSenior, getProvisioningState } from "./actions";
import { provisionProtectionNumber, releaseProtectionNumber } from "@/app/actions/provisioning";

const RUNS = { numRuns: 100 };
const idArb = fc.stringMatching(/^[a-z0-9]{3,20}$/);
const addInput = { name: "Test Senior", email: "senior@example.com", password: "fake-password", personalNumber: "+15550100" };

const expectNoProtectionNumberOrSignalwireAccess = () => {
  expect(m.pnFindUnique).not.toHaveBeenCalled();
  expect(m.pnCreate).not.toHaveBeenCalled();
  expect(m.pnUpdateMany).not.toHaveBeenCalled();
  expect(m.pnUpsert).not.toHaveBeenCalled();
  expect(m.pnDelete).not.toHaveBeenCalled();
  expect(m.transaction).not.toHaveBeenCalled();
  expect(m.purchaseNumber).not.toHaveBeenCalled();
  expect(m.configureInboundHandler).not.toHaveBeenCalled();
  expect(m.releaseNumber).not.toHaveBeenCalled();
};

describe("senior-phone-number-provisioning properties (caregiver actions)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.findAvailableSeatId.mockResolvedValue("seat1");
    m.assignSeatToSenior.mockResolvedValue(true);
  });

  it("Feature: senior-phone-number-provisioning, Property 1: adding a senior with a seat always schedules provisioning", async () => {
    // **Validates: Requirements 1.1**
    await fc.assert(
      fc.asyncProperty(idArb, idArb, async (caregiverId, seniorId) => {
        vi.clearAllMocks();
        m.getSession.mockResolvedValue({ user: { id: caregiverId } });
        m.findAvailableSeatId.mockResolvedValue("seat1");
        m.assignSeatToSenior.mockResolvedValue(true);
        m.createSeniorProfile.mockResolvedValue({ ok: true, seniorId });

        const result = await addSenior(addInput);

        expect(result.ok).toBe(true);
        expect(m.schedule).toHaveBeenCalledTimes(1);
        expect(m.schedule).toHaveBeenCalledWith({ caregiverUserId: caregiverId, seniorId });
      }),
      RUNS,
    );
  });

  it("Feature: senior-phone-number-provisioning, Property 3: addSenior does not wait on slow provisioning", async () => {
    // **Validates: Requirements 1.3**
    await fc.assert(
      fc.asyncProperty(idArb, idArb, fc.boolean(), async (caregiverId, seniorId, neverResolves) => {
        vi.clearAllMocks();
        m.getSession.mockResolvedValue({ user: { id: caregiverId } });
        m.findAvailableSeatId.mockResolvedValue("seat1");
        m.assignSeatToSenior.mockResolvedValue(true);
        m.createSeniorProfile.mockResolvedValue({ ok: true, seniorId });

        let provisioningSettled = false;
        // Background work started by the scheduler; it is never awaited by addSenior.
        m.schedule.mockImplementation(() => {
          void (neverResolves
            ? new Promise<void>(() => {})
            : new Promise<void>((resolve) => setTimeout(resolve, 200))
          ).then(() => {
            provisioningSettled = true;
          });
        });

        const result = await addSenior(addInput);

        expect(result).toEqual({ ok: true, seniorId });
        expect(provisioningSettled).toBe(false);
        expect(m.schedule).toHaveBeenCalledTimes(1);
      }),
      RUNS,
    );
  });

  describe("Property 15: unauthorized caregivers cannot read or act on another senior's number", () => {
    it("Feature: senior-phone-number-provisioning, Property 15: getProvisioningState without a session or care link", async () => {
      // **Validates: Requirements 4.6**
      await fc.assert(
        fc.asyncProperty(idArb, idArb, fc.boolean(), async (caregiverId, seniorId, hasSession) => {
          vi.clearAllMocks();
          if (hasSession) {
            m.getSession.mockResolvedValue({ user: { id: caregiverId } });
            m.assertCareLink.mockRejectedValue(new m.AuthorizationError("no link"));
          } else {
            m.getSession.mockResolvedValue(null);
          }

          expect(await getProvisioningState({ seniorId })).toEqual({ ok: false, code: "unauthorized" });
          expect(m.pnFindUnique).not.toHaveBeenCalled();
        }),
        RUNS,
      );
    });

    it("Feature: senior-phone-number-provisioning, Property 15: provision/release without a care link never touch the number or SignalWire", async () => {
      // **Validates: Requirements 4.6**
      await fc.assert(
        fc.asyncProperty(
          idArb,
          idArb,
          fc.option(fc.stringMatching(/^[0-9]{3}$/), { nil: undefined }),
          async (caregiverUserId, seniorId, areaCode) => {
            vi.clearAllMocks();
            m.assertCareLink.mockRejectedValue(new m.AuthorizationError("no link"));

            const provisioned = await provisionProtectionNumber({ caregiverUserId, seniorId, areaCode });
            expect(provisioned.ok).toBe(false);
            expect(!provisioned.ok && provisioned.code).toBe("unauthorized");

            const released = await releaseProtectionNumber({ caregiverUserId, seniorId });
            expect(released.ok).toBe(false);
            expect(!released.ok && released.code).toBe("unauthorized");

            expectNoProtectionNumberOrSignalwireAccess();
          },
        ),
        RUNS,
      );
    });
  });
});
