import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property tests for the Settings consent withdrawal action (task 5.2).
// The Prisma client is replaced by a small stateful in-memory fake so the real
// `withdrawMyConsent`, `withdrawConsent` and forwarding gate run end to end.

interface FakeSenior {
  id: string;
  userId: string;
  forwardingActive: boolean;
  consent: { id: string; withdrawn: boolean } | null;
  subscription: { state: string } | null;
}

const { db, authMock, auditMock } = vi.hoisted(() => ({
  db: { senior: null as unknown as FakeSenior },
  authMock: { api: { getSession: vi.fn() } },
  auditMock: { recordAuditEvent: vi.fn() },
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/audit", () => auditMock);
vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      findUnique: vi.fn(async (args: { where: { id?: string; userId?: string } }) => {
        const s = db.senior;
        if (args.where.userId !== undefined) {
          return s.userId === args.where.userId ? { id: s.id } : null;
        }
        return s.id === args.where.id
          ? { consent: s.consent, subscription: s.subscription }
          : null;
      }),
      update: vi.fn(async (args: { data: { forwardingActive: boolean } }) => {
        db.senior.forwardingActive = args.data.forwardingActive;
        return {};
      }),
    },
    consentRecord: {
      findUnique: vi.fn(async () => (db.senior.consent ? { id: db.senior.consent.id } : null)),
      update: vi.fn(async (args: { data: { withdrawn: boolean } }) => {
        if (db.senior.consent) db.senior.consent.withdrawn = args.data.withdrawn;
        return {};
      }),
    },
  },
}));

import { isForwardingActive } from "@/lib/screening";
import { withdrawMyConsent } from "./settings-consent";

const subscriptionStates = fc.constantFrom(
  null,
  "active",
  "trial",
  "past_due",
  "canceled",
  "incomplete",
);

const makeSenior = (
  consent: FakeSenior["consent"],
  subscriptionState: string | null,
  forwardingActive: boolean,
): FakeSenior => ({
  id: "sen_1",
  userId: "user_1",
  forwardingActive,
  consent,
  subscription: subscriptionState === null ? null : { state: subscriptionState },
});

beforeEach(() => {
  vi.clearAllMocks();
  authMock.api.getSession.mockResolvedValue({ user: { id: "user_1" } });
});

describe("Property 4: consent withdrawal always deactivates forwarding", () => {
  // **Validates: Requirements 5.2, 5.3**
  it("leaves isForwardingActive false for any subscription state and trial flag", async () => {
    await fc.assert(
      fc.asyncProperty(
        subscriptionStates,
        fc.boolean(),
        fc.boolean(),
        async (subscriptionState, alreadyWithdrawn, trialFlag) => {
          vi.stubEnv("TRIAL_FORWARDING", trialFlag ? "true" : "false");
          db.senior = makeSenior(
            { id: "con_1", withdrawn: alreadyWithdrawn },
            subscriptionState,
            !alreadyWithdrawn && (subscriptionState === "active" || subscriptionState === "trial"),
          );

          const result = await withdrawMyConsent();

          expect(result.ok).toBe(true);
          expect(db.senior.consent?.withdrawn).toBe(true);
          expect(db.senior.forwardingActive).toBe(false);
          expect(
            isForwardingActive({
              hasValidConsent: db.senior.consent !== null && !db.senior.consent.withdrawn,
              subscriptionState: db.senior.subscription?.state as never,
            }),
          ).toBe(false);
        },
      ),
      { numRuns: 50 },
    );
    vi.unstubAllEnvs();
  });
});

describe("Property 5: withdrawal is rejected without a Consent_Record and changes nothing", () => {
  // **Validates: Requirements 5.6**
  it("returns a failure and leaves the Senior untouched", async () => {
    await fc.assert(
      fc.asyncProperty(
        subscriptionStates,
        fc.boolean(),
        async (subscriptionState, forwardingActive) => {
          db.senior = makeSenior(null, subscriptionState, forwardingActive);
          const before = JSON.parse(JSON.stringify(db.senior));
          auditMock.recordAuditEvent.mockClear();

          const result = await withdrawMyConsent();

          expect(result.ok).toBe(false);
          expect(db.senior).toEqual(before);
          expect(auditMock.recordAuditEvent).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 50 },
    );
  });
});
