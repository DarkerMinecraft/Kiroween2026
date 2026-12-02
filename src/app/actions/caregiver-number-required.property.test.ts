import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SUBSCRIPTION_STATES } from "@/lib/constants";

// Feature: caregiver-dashboard-management, Property 12: A Caregiver with no Caregiver_Contact_Number can never subscribe or record consent
// **Validates: Requirements 6.11**
//
// With zero contact numbers, `subscribeFamilyPlan` and `submitConsent` always
// reject with `caregiver_number_required`, whatever the other state is, and
// perform no write and no Stripe call.

const { stripeMock, authzMock, prismaMock } = vi.hoisted(() => {
  const stripeMock = {
    ensureBillingAccount: vi.fn(),
    createFamilySubscription: vi.fn(),
    cancelSubscription: vi.fn(),
  };
  const authzMock = { assertCareLink: vi.fn() };
  const prismaMock = {
    caregiverProfile: { findUnique: vi.fn() },
    caregiverContactNumber: { count: vi.fn() },
    subscription: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    careLink: { findMany: vi.fn() },
    seniorProfile: { findUnique: vi.fn(), update: vi.fn() },
    consentRecord: { upsert: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  };
  return { stripeMock, authzMock, prismaMock };
});

vi.mock("@/lib/stripe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stripe")>();
  return {
    BillingError: actual.BillingError,
    clampQuantity: actual.clampQuantity,
    ensureBillingAccount: stripeMock.ensureBillingAccount,
    createFamilySubscription: stripeMock.createFamilySubscription,
    cancelSubscription: stripeMock.cancelSubscription,
  };
});

vi.mock("@/lib/authz", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authz")>();
  return {
    AuthorizationError: actual.AuthorizationError,
    assertCareLink: authzMock.assertCareLink,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { submitConsent } from "./consent";
import { subscribeFamilyPlan } from "./family-billing";

afterEach(() => {
  vi.clearAllMocks();
});

const idArb = fc
  .string({ minLength: 1, maxLength: 20 })
  .filter((value) => value.trim().length > 0);

const subscriptionStateArb = fc.constantFrom(
  null,
  ...Object.values(SUBSCRIPTION_STATES),
);

const expectNoWritesOrStripe = () => {
  expect(prismaMock.subscription.upsert).not.toHaveBeenCalled();
  expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  expect(prismaMock.consentRecord.upsert).not.toHaveBeenCalled();
  expect(prismaMock.consentRecord.update).not.toHaveBeenCalled();
  expect(prismaMock.seniorProfile.update).not.toHaveBeenCalled();
  expect(stripeMock.ensureBillingAccount).not.toHaveBeenCalled();
  expect(stripeMock.createFamilySubscription).not.toHaveBeenCalled();
  expect(stripeMock.cancelSubscription).not.toHaveBeenCalled();
};

describe("Property 12: no Caregiver_Contact_Number blocks subscribe and consent", () => {
  it("subscribeFamilyPlan always rejects with caregiver_number_required and makes no write or Stripe call", async () => {
    await fc.assert(
      fc.asyncProperty(
        idArb,
        idArb,
        idArb,
        subscriptionStateArb,
        fc.boolean(),
        async (userId, seniorId, caregiverId, state, hasConsent) => {
          vi.clearAllMocks();
          authzMock.assertCareLink.mockResolvedValue(undefined);
          prismaMock.caregiverProfile.findUnique.mockResolvedValue({
            id: caregiverId,
            user: { email: "cg@example.com", name: "Care Giver" },
          });
          prismaMock.caregiverContactNumber.count.mockResolvedValue(0);
          prismaMock.subscription.findUnique.mockResolvedValue(
            state ? { state } : null,
          );
          prismaMock.seniorProfile.findUnique.mockResolvedValue({
            consent: hasConsent ? { withdrawn: false } : null,
            subscription: state ? { state } : null,
          });

          const result = await subscribeFamilyPlan({
            caregiverUserId: userId,
            seniorId,
          });

          expect(result).toMatchObject({
            ok: false,
            code: "caregiver_number_required",
          });
          expectNoWritesOrStripe();
        },
      ),
      { numRuns: 100 },
    );
  });

  it("submitConsent always rejects with caregiver_number_required and makes no write", async () => {
    await fc.assert(
      fc.asyncProperty(
        idArb,
        idArb,
        subscriptionStateArb,
        fc.boolean(),
        fc.boolean(),
        async (seniorId, protectionNumber, state, hasConsent, withdrawn) => {
          vi.clearAllMocks();
          prismaMock.seniorProfile.findUnique.mockResolvedValue({
            id: seniorId.trim(),
            consent: hasConsent ? { id: "con_1", withdrawn } : null,
            subscription: state ? { state } : null,
          });
          prismaMock.caregiverContactNumber.count.mockResolvedValue(0);

          const result = await submitConsent({ seniorId, protectionNumber });

          expect(result).toMatchObject({
            ok: false,
            code: "caregiver_number_required",
          });
          expectNoWritesOrStripe();
        },
      ),
      { numRuns: 100 },
    );
  });
});
