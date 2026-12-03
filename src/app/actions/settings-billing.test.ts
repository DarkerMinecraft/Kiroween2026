import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SUBSCRIPTION_STATES } from "@/lib/constants";

/**
 * Unit tests for the Settings billing Server Actions
 * (`src/app/actions/settings-billing.ts`). The Stripe wrapper, prisma, auth,
 * audit and email are mocked; the real BillingError is kept so the actions'
 * `instanceof` branches fire as in production.
 *
 * Covers Req 9.1, 9.6, 9.7, 9.8, 9.10, 9.11, 11.4.
 */

const { stripeMock, prismaMock, authMock, auditMock, emailMock } = vi.hoisted(() => ({
  stripeMock: {
    createBillingPortalSession: vi.fn(),
    resumeScheduledCancellation: vi.fn(),
    retrieveSubscriptionPeriodEnd: vi.fn(),
    scheduleCancelAtPeriodEnd: vi.fn(),
  },
  prismaMock: {
    subscription: { findFirst: vi.fn(), update: vi.fn() },
    billingAccount: { findFirst: vi.fn() },
  },
  authMock: { api: { getSession: vi.fn() } },
  auditMock: { recordAuditEvent: vi.fn() },
  emailMock: { sendCancellationEmail: vi.fn() },
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/audit", () => auditMock);
vi.mock("@/lib/cancellation-email", () => emailMock);
vi.mock("@/lib/log-redaction", () => ({ logError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/stripe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stripe")>();
  return { BillingError: actual.BillingError, ...stripeMock };
});

import { BillingError } from "@/lib/stripe";
import {
  cancelMySubscription,
  listMySubscriptions,
  openBillingPortal,
  resumeMySubscription,
} from "./settings-billing";

const USER = { id: "user_1", email: "user@example.com" };
const PERIOD_END = new Date("2027-01-31T00:00:00.000Z");

const baseSub = (over: Record<string, unknown> = {}) => ({
  id: "sub_local",
  stripeSubscriptionId: "sub_stripe",
  state: SUBSCRIPTION_STATES.active,
  cancelAtPeriodEnd: false,
  periodEndAt: null,
  ...over,
});

beforeEach(() => {
  authMock.api.getSession.mockResolvedValue({ user: USER });
  prismaMock.subscription.findFirst.mockResolvedValue(baseSub());
  prismaMock.subscription.update.mockResolvedValue({});
  stripeMock.scheduleCancelAtPeriodEnd.mockResolvedValue({ periodEnd: PERIOD_END });
  stripeMock.resumeScheduledCancellation.mockResolvedValue(undefined);
  stripeMock.retrieveSubscriptionPeriodEnd.mockResolvedValue(null);
  process.env.BETTER_AUTH_URL = "https://app.example.test/";
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("cancelMySubscription", () => {
  it("schedules cancellation, writes display fields only, audits and emails (Req 9.1)", async () => {
    const result = await cancelMySubscription("sub_local");

    expect(result).toEqual({ ok: true, status: "scheduled", periodEndAt: PERIOD_END });
    expect(stripeMock.scheduleCancelAtPeriodEnd).toHaveBeenCalledWith("sub_stripe");
    expect(prismaMock.subscription.update).toHaveBeenCalledWith({
      where: { id: "sub_local" },
      data: { cancelAtPeriodEnd: true, periodEndAt: PERIOD_END },
    });
    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(USER.id, "subscription_cancel_scheduled");
    expect(emailMock.sendCancellationEmail).toHaveBeenCalledWith(USER.email, PERIOD_END);
  });

  it("rejects when signed out without touching Stripe", async () => {
    authMock.api.getSession.mockResolvedValue(null);
    const result = await cancelMySubscription("sub_local");
    expect(result).toMatchObject({ ok: false, code: "not_signed_in" });
    expect(stripeMock.scheduleCancelAtPeriodEnd).not.toHaveBeenCalled();
  });

  it("rejects a subscription the user does not own with no Stripe call (Req 9.7)", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(null);
    const result = await cancelMySubscription("sub_foreign");

    expect(result).toMatchObject({ ok: false, code: "not_authorized" });
    expect(stripeMock.scheduleCancelAtPeriodEnd).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(prismaMock.subscription.findFirst.mock.calls[0][0].where.billingAccount.OR).toEqual([
      { caregiver: { userId: USER.id } },
      { partner: { userId: USER.id } },
    ]);
  });

  it("returns already_canceled with no Stripe call or write (Req 9.9)", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(
      baseSub({ state: SUBSCRIPTION_STATES.canceled, periodEndAt: PERIOD_END }),
    );
    const result = await cancelMySubscription("sub_local");

    expect(result).toEqual({ ok: true, status: "already_canceled", periodEndAt: PERIOD_END });
    expect(stripeMock.scheduleCancelAtPeriodEnd).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("returns already_scheduled with no second Stripe call, audit or email (Req 9.8)", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(
      baseSub({ cancelAtPeriodEnd: true, periodEndAt: PERIOD_END }),
    );
    const result = await cancelMySubscription("sub_local");

    expect(result).toEqual({ ok: true, status: "already_scheduled", periodEndAt: PERIOD_END });
    expect(stripeMock.scheduleCancelAtPeriodEnd).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(auditMock.recordAuditEvent).not.toHaveBeenCalled();
    expect(emailMock.sendCancellationEmail).not.toHaveBeenCalled();
  });

  it("leaves local data unchanged when Stripe fails (Req 9.6)", async () => {
    stripeMock.scheduleCancelAtPeriodEnd.mockRejectedValue(
      new BillingError("scheduleCancelAtPeriodEnd", "stripe down"),
    );
    const result = await cancelMySubscription("sub_local");

    expect(result).toEqual({
      ok: false,
      code: "billing_failed",
      message: "Billing failed. Your subscription was not changed.",
    });
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(auditMock.recordAuditEvent).not.toHaveBeenCalled();
    expect(emailMock.sendCancellationEmail).not.toHaveBeenCalled();
  });

  it("schedules a prepaid unassigned seat the same way (Req 9.10)", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(baseSub({ seniorId: null }));
    const result = await cancelMySubscription("sub_local");

    expect(result).toMatchObject({ ok: true, status: "scheduled" });
    expect(stripeMock.scheduleCancelAtPeriodEnd).toHaveBeenCalledWith("sub_stripe");
  });

  it("never writes `state` or `quantity` for a Partner subscription (Req 9.11)", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(baseSub({ quantity: 7 }));
    await cancelMySubscription("sub_local");

    const data = prismaMock.subscription.update.mock.calls[0][0].data;
    expect(Object.keys(data).sort()).toEqual(["cancelAtPeriodEnd", "periodEndAt"]);
  });
});

describe("resumeMySubscription", () => {
  it("clears a scheduled cancellation", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(baseSub({ cancelAtPeriodEnd: true }));
    const result = await resumeMySubscription("sub_local");

    expect(result).toEqual({ ok: true, status: "resumed" });
    expect(stripeMock.resumeScheduledCancellation).toHaveBeenCalledWith("sub_stripe");
    expect(prismaMock.subscription.update).toHaveBeenCalledWith({
      where: { id: "sub_local" },
      data: { cancelAtPeriodEnd: false },
    });
  });

  it("rejects a foreign subscription", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(null);
    expect(await resumeMySubscription("x")).toMatchObject({ ok: false, code: "not_authorized" });
    expect(stripeMock.resumeScheduledCancellation).not.toHaveBeenCalled();
  });

  it("rejects a canceled subscription", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(
      baseSub({ state: SUBSCRIPTION_STATES.canceled, cancelAtPeriodEnd: true }),
    );
    expect(await resumeMySubscription("sub_local")).toMatchObject({
      ok: false,
      code: "already_canceled",
    });
    expect(stripeMock.resumeScheduledCancellation).not.toHaveBeenCalled();
  });

  it("is a no-op when nothing is scheduled", async () => {
    expect(await resumeMySubscription("sub_local")).toEqual({ ok: true, status: "not_scheduled" });
    expect(stripeMock.resumeScheduledCancellation).not.toHaveBeenCalled();
  });

  it("leaves local data unchanged on Stripe failure", async () => {
    prismaMock.subscription.findFirst.mockResolvedValue(baseSub({ cancelAtPeriodEnd: true }));
    stripeMock.resumeScheduledCancellation.mockRejectedValue(
      new BillingError("resumeScheduledCancellation", "boom"),
    );
    expect(await resumeMySubscription("sub_local")).toMatchObject({
      ok: false,
      code: "billing_failed",
    });
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });
});

describe("listMySubscriptions", () => {
  const seat = {
    id: "sub_seat",
    stripeSubscriptionId: "sub_stripe_seat",
    state: SUBSCRIPTION_STATES.active,
    monthlyPriceCents: 1500,
    quantity: null,
    cancelAtPeriodEnd: false,
    periodEndAt: null,
    seniorId: null,
    senior: null,
  };

  it("labels a prepaid seat as unassigned for a Caregiver (Req 9.10)", async () => {
    prismaMock.billingAccount.findFirst.mockResolvedValue({
      caregiverId: "cg_1",
      subscriptions: [seat],
    });
    const [row] = await listMySubscriptions();
    expect(row).toMatchObject({ plan: "family", assignedSeniorLabel: "Unassigned seat" });
  });

  it("reports Partner quantity unchanged with no senior label (Req 9.11)", async () => {
    prismaMock.billingAccount.findFirst.mockResolvedValue({
      caregiverId: null,
      subscriptions: [{ ...seat, quantity: 12 }],
    });
    const [row] = await listMySubscriptions();
    expect(row).toMatchObject({ plan: "partner", quantity: 12, assignedSeniorLabel: null });
  });

  it("falls back to local period end when Stripe read fails", async () => {
    stripeMock.retrieveSubscriptionPeriodEnd.mockRejectedValue(
      new BillingError("retrieveSubscriptionPeriodEnd", "x"),
    );
    prismaMock.billingAccount.findFirst.mockResolvedValue({
      caregiverId: "cg_1",
      subscriptions: [{ ...seat, periodEndAt: PERIOD_END }],
    });
    const [row] = await listMySubscriptions();
    expect(row).toMatchObject({ periodEndAt: PERIOD_END, periodEndUnavailable: true });
  });
});

describe("openBillingPortal", () => {
  it("returns the portal url, returning to /settings (Req 11.4)", async () => {
    prismaMock.billingAccount.findFirst.mockResolvedValue({ stripeCustomerId: "cus_1" });
    stripeMock.createBillingPortalSession.mockResolvedValue({ url: "https://portal.example/s" });

    const result = await openBillingPortal();

    expect(result).toEqual({ ok: true, url: "https://portal.example/s" });
    expect(stripeMock.createBillingPortalSession).toHaveBeenCalledWith(
      "cus_1",
      "https://app.example.test/settings",
    );
  });

  it("returns a failure message when Stripe fails (Req 11.4)", async () => {
    prismaMock.billingAccount.findFirst.mockResolvedValue({ stripeCustomerId: "cus_1" });
    stripeMock.createBillingPortalSession.mockRejectedValue(
      new BillingError("createBillingPortalSession", "down"),
    );
    const result = await openBillingPortal();
    expect(result).toMatchObject({ ok: false });
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("fails without a billing account and when signed out", async () => {
    prismaMock.billingAccount.findFirst.mockResolvedValue(null);
    expect(await openBillingPortal()).toMatchObject({ ok: false });
    expect(stripeMock.createBillingPortalSession).not.toHaveBeenCalled();

    authMock.api.getSession.mockResolvedValue(null);
    expect(await openBillingPortal()).toMatchObject({ ok: false });
  });
});
