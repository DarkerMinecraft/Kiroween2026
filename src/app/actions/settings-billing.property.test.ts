import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property tests for Settings billing cancel/resume (task 4.5).
// Prisma and Stripe are replaced by stateful in-memory fakes.

interface FakeSub {
  id: string;
  stripeSubscriptionId: string;
  ownerUserId: string;
  state: string;
  cancelAtPeriodEnd: boolean;
  periodEndAt: Date | null;
}

const { db, stripeCalls, stripeBehavior, authMock, BillingErrorMock } = vi.hoisted(() => {
  class BillingErrorMock extends Error {
    operation = "test";
  }
  return {
    db: { sub: null as unknown as FakeSub },
    stripeCalls: { schedule: 0, resume: 0 },
    stripeBehavior: { fail: false, periodEnd: new Date(0) },
    authMock: { api: { getSession: vi.fn() } },
    BillingErrorMock,
  };
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/audit", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/cancellation-email", () => ({ sendCancellationEmail: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  BillingError: BillingErrorMock,
  createBillingPortalSession: vi.fn(),
  retrieveSubscriptionPeriodEnd: vi.fn(),
  scheduleCancelAtPeriodEnd: vi.fn(async () => {
    stripeCalls.schedule += 1;
    if (stripeBehavior.fail) throw new BillingErrorMock("stripe down");
    return { periodEnd: stripeBehavior.periodEnd };
  }),
  resumeScheduledCancellation: vi.fn(async () => {
    stripeCalls.resume += 1;
    if (stripeBehavior.fail) throw new BillingErrorMock("stripe down");
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    subscription: {
      findFirst: vi.fn(
        async (args: {
          where: { id: string; billingAccount: { OR: Array<{ caregiver?: { userId: string } }> } };
        }) => {
          const s = db.sub;
          const userIds = args.where.billingAccount.OR.map(
            (c) => c.caregiver?.userId ?? (c as { partner?: { userId: string } }).partner?.userId,
          );
          if (s.id !== args.where.id || !userIds.includes(s.ownerUserId)) return null;
          return {
            id: s.id,
            stripeSubscriptionId: s.stripeSubscriptionId,
            state: s.state,
            cancelAtPeriodEnd: s.cancelAtPeriodEnd,
            periodEndAt: s.periodEndAt,
          };
        },
      ),
      update: vi.fn(
        async (args: { data: { cancelAtPeriodEnd?: boolean; periodEndAt?: Date } }) => {
          Object.assign(db.sub, args.data);
          return {};
        },
      ),
    },
  },
}));

import { cancelMySubscription, resumeMySubscription } from "./settings-billing";

const cancelableState = fc.constantFrom("active", "trial", "past_due");
const msArb = fc.integer({ min: 1_000_000_000_000, max: 2_000_000_000_000 });

const makeSub = (state: string, cancelAtPeriodEnd: boolean, periodMs: number | null): FakeSub => ({
  id: "sub_1",
  stripeSubscriptionId: "stripe_sub_1",
  ownerUserId: "owner",
  state,
  cancelAtPeriodEnd,
  periodEndAt: periodMs === null ? null : new Date(periodMs),
});

const snapshot = () => ({
  state: db.sub.state,
  cancelAtPeriodEnd: db.sub.cancelAtPeriodEnd,
  periodEndAt: db.sub.periodEndAt?.getTime() ?? null,
});

const signInAs = (id: string) =>
  authMock.api.getSession.mockResolvedValue({ user: { id, email: `${id}@example.test` } });

beforeEach(() => {
  vi.clearAllMocks();
  stripeCalls.schedule = 0;
  stripeCalls.resume = 0;
  stripeBehavior.fail = false;
  signInAs("owner");
});

describe("settings billing properties", () => {
  // Feature: user-settings-privacy-subscription, Property 11
  it("Property 11: cancellation scheduling is idempotent per subscription", async () => {
    await fc.assert(
      fc.asyncProperty(cancelableState, msArb, msArb, async (state, before, end) => {
        stripeCalls.schedule = 0;
        db.sub = makeSub(state, false, before);
        stripeBehavior.periodEnd = new Date(end);

        const first = await cancelMySubscription("sub_1");
        const second = await cancelMySubscription("sub_1");

        expect(first).toMatchObject({ ok: true, status: "scheduled" });
        expect(second).toMatchObject({ ok: true, status: "already_scheduled" });
        expect(db.sub.cancelAtPeriodEnd).toBe(true);
        expect(stripeCalls.schedule).toBe(1);
      }),
      { numRuns: 50 },
    );
  });

  // Feature: user-settings-privacy-subscription, Property 12
  it("Property 12: cancellation ownership is enforced", async () => {
    await fc.assert(
      fc.asyncProperty(
        cancelableState,
        fc.boolean(),
        fc.constantFrom("intruder", "other_2", "x"),
        msArb,
        async (state, scheduled, actor, periodMs) => {
          stripeCalls.schedule = 0;
          db.sub = makeSub(state, scheduled, periodMs);
          const before = snapshot();
          signInAs(actor);

          const result = await cancelMySubscription("sub_1");

          expect(result).toMatchObject({ ok: false, code: "not_authorized" });
          expect(stripeCalls.schedule).toBe(0);
          expect(snapshot()).toEqual(before);
        },
      ),
      { numRuns: 50 },
    );
  });

  // Feature: user-settings-privacy-subscription, Property 13
  it("Property 13: cancel then resume returns to the prior renewal state", async () => {
    await fc.assert(
      fc.asyncProperty(cancelableState, msArb, msArb, async (state, before, end) => {
        db.sub = makeSub(state, false, before);
        stripeBehavior.periodEnd = new Date(end);

        await cancelMySubscription("sub_1");
        const resumed = await resumeMySubscription("sub_1");

        expect(resumed).toMatchObject({ ok: true, status: "resumed" });
        expect(db.sub.cancelAtPeriodEnd).toBe(false);
        expect(db.sub.state).toBe(state);
        expect(db.sub.periodEndAt).not.toBeNull();
      }),
      { numRuns: 50 },
    );
  });

  // Feature: user-settings-privacy-subscription, Property 14
  it("Property 14: a Stripe failure during cancel or resume leaves state unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(
        cancelableState,
        fc.boolean(),
        fc.option(msArb, { nil: null }),
        async (state, scheduled, periodMs) => {
          db.sub = makeSub(state, scheduled, periodMs);
          const before = snapshot();
          stripeBehavior.fail = true;

          const result = scheduled
            ? await resumeMySubscription("sub_1")
            : await cancelMySubscription("sub_1");

          expect(result).toMatchObject({ ok: false, code: "billing_failed" });
          expect(snapshot()).toEqual(before);
        },
      ),
      { numRuns: 50 },
    );
  });
});
