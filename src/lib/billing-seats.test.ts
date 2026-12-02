import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaidCheckoutSession } from "@/lib/stripe";

const prismaMock = vi.hoisted(() => ({
  billingAccount: { findUnique: vi.fn() },
  subscription: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    upsert: vi.fn(),
    count: vi.fn(),
    updateMany: vi.fn(),
  },
  careLink: { findFirst: vi.fn() },
  seniorProfile: { findUnique: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import {
  assignSeatToSenior,
  countAvailableSeats,
  recordPaidCheckout,
} from "@/lib/billing-seats";

const paid = (overrides: Partial<PaidCheckoutSession> = {}): PaidCheckoutSession => ({
  sessionId: "cs_test_1",
  stripeCustomerId: "cus_fake",
  stripeSubscriptionId: "sub_fake",
  state: "active",
  caregiverId: "cg1",
  seniorId: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.billingAccount.findUnique.mockResolvedValue({ id: "ba1", stripeCustomerId: "cus_fake" });
  prismaMock.subscription.findUnique.mockResolvedValue(null);
  prismaMock.seniorProfile.findUnique.mockResolvedValue({ consent: null, subscription: { state: "active" } });
});

describe("recordPaidCheckout", () => {
  it("creates an unassigned seat for a paid session", async () => {
    const result = await recordPaidCheckout(paid(), "cg1");
    expect(result).toEqual({ ok: true, outcome: "seat_created" });
    const data = prismaMock.subscription.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ billingAccountId: "ba1", stripeSubscriptionId: "sub_fake", state: "active" });
    expect(data.seniorId).toBeUndefined();
  });

  it("is idempotent for a subscription it already stored", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({ id: "sub-row" });
    const result = await recordPaidCheckout(paid(), "cg1");
    expect(result).toEqual({ ok: true, outcome: "already_recorded" });
    expect(prismaMock.subscription.create).not.toHaveBeenCalled();
  });

  it("rejects a session that belongs to another caregiver", async () => {
    const result = await recordPaidCheckout(paid({ caregiverId: "cg-other" }), "cg1");
    expect(result).toEqual({ ok: false, reason: "wrong_caregiver" });
    expect(prismaMock.subscription.create).not.toHaveBeenCalled();
  });

  it("rejects a session whose Stripe customer does not match the billing account", async () => {
    const result = await recordPaidCheckout(paid({ stripeCustomerId: "cus_other" }), "cg1");
    expect(result).toEqual({ ok: false, reason: "unknown_account" });
  });

  it("subscribes an existing linked senior when the session names one", async () => {
    prismaMock.careLink.findFirst.mockResolvedValue({ id: "l1" });
    const result = await recordPaidCheckout(paid({ seniorId: "s1" }), "cg1");
    expect(result).toEqual({ ok: true, outcome: "senior_subscribed" });
    expect(prismaMock.subscription.upsert).toHaveBeenCalled();
  });

  it("rejects a named senior the caregiver is not linked to", async () => {
    prismaMock.careLink.findFirst.mockResolvedValue(null);
    const result = await recordPaidCheckout(paid({ seniorId: "s9" }), "cg1");
    expect(result).toEqual({ ok: false, reason: "invalid_senior" });
  });
});

describe("seats", () => {
  it("counts only active, unassigned seats for the caregiver", async () => {
    prismaMock.subscription.count.mockResolvedValue(2);
    expect(await countAvailableSeats("user-1")).toBe(2);
    expect(prismaMock.subscription.count.mock.calls[0][0].where).toMatchObject({
      seniorId: null,
      partnerId: null,
      state: "active",
      billingAccount: { caregiver: { userId: "user-1" } },
    });
  });

  it("assigns a seat only if it is still unassigned", async () => {
    prismaMock.subscription.updateMany.mockResolvedValue({ count: 1 });
    expect(await assignSeatToSenior("seat1", "s1")).toBe(true);
    expect(prismaMock.subscription.updateMany.mock.calls[0][0].where).toMatchObject({
      id: "seat1",
      seniorId: null,
    });
  });

  it("reports false when another request took the seat", async () => {
    prismaMock.subscription.updateMany.mockResolvedValue({ count: 0 });
    expect(await assignSeatToSenior("seat1", "s1")).toBe(false);
    expect(prismaMock.seniorProfile.update).not.toHaveBeenCalled();
  });
});
