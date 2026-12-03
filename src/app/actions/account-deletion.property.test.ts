import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property tests for account deletion (task 7.2). Prisma is replaced by a small
// stateful in-memory fake with snapshot/rollback transactions, so the real
// `deleteMyAccount` runs end to end against it.

type TestRole = "caregiver" | "senior" | "partner";

interface FakeState {
  users: string[];
  /** userId -> role, read by the mocked resolveRole. */
  roles: Record<string, TestRole>;
  caregiverProfiles: { id: string; userId: string }[];
  partnerProfiles: { id: string; userId: string }[];
  seniorProfiles: { id: string; userId: string }[];
  careLinks: { id: string; caregiverId: string; seniorId: string; active: boolean }[];
  partnerMemberships: { id: string; partnerId: string; seniorId: string; active: boolean }[];
  subscriptions: {
    stripeSubscriptionId: string;
    state: string;
    billingOwnerUserId: string | null;
    seniorId: string | null;
  }[];
  numbers: { seniorId: string; signalwireId: string }[];
  consents: { id: string; seniorId: string }[];
  callRecords: { id: string; seniorId: string }[];
  retention: { stripeSubscriptionId: string }[];
  audit: { userId: string; action: string }[];
}

const emptyState = (): FakeState => ({
  users: [],
  roles: {},
  caregiverProfiles: [],
  partnerProfiles: [],
  seniorProfiles: [],
  careLinks: [],
  partnerMemberships: [],
  subscriptions: [],
  numbers: [],
  consents: [],
  callRecords: [],
  retention: [],
  audit: [],
});

const { db, authMock, stripeMock, signalwireMock, failure, linkUpdates } = vi.hoisted(() => {
  class BillingError extends Error {}
  class TelephonyError extends Error {}
  return {
    db: { s: null as unknown as FakeState },
    authMock: {
      api: { getSession: vi.fn(), signOut: vi.fn() },
      $context: Promise.resolve({ password: { verify: vi.fn(async () => true) } }),
    },
    stripeMock: { BillingError, cancelSubscription: vi.fn() },
    signalwireMock: { TelephonyError, releaseNumber: vi.fn() },
    failure: { failTx: false },
    linkUpdates: [] as { caregiverId: string; active: boolean }[],
  };
});

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ delete: vi.fn(), set: vi.fn(), get: vi.fn() })),
}));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/stripe", () => stripeMock);
vi.mock("@/lib/signalwire", () => signalwireMock);
vi.mock("@/lib/log-redaction", () => ({ logError: vi.fn() }));
vi.mock("@/lib/screening", () => ({ regateSeniorForwarding: vi.fn(async () => undefined) }));
vi.mock("@/lib/authz", () => ({
  resolveRole: vi.fn(async (userId: string) => db.s.roles[userId] ?? null),
}));
vi.mock("@/lib/audit", () => ({
  recordAuditEvent: vi.fn(async (userId: string, action: string) => {
    db.s.audit.push({ userId, action });
  }),
}));

function cascadeDeleteUser(userId: string): void {
  const s = db.s;
  const seniorIds = s.seniorProfiles.filter((p) => p.userId === userId).map((p) => p.id);
  const caregiverIds = s.caregiverProfiles.filter((p) => p.userId === userId).map((p) => p.id);
  const partnerIds = s.partnerProfiles.filter((p) => p.userId === userId).map((p) => p.id);
  s.users = s.users.filter((u) => u !== userId);
  delete s.roles[userId];
  s.seniorProfiles = s.seniorProfiles.filter((p) => p.userId !== userId);
  s.caregiverProfiles = s.caregiverProfiles.filter((p) => p.userId !== userId);
  s.partnerProfiles = s.partnerProfiles.filter((p) => p.userId !== userId);
  s.careLinks = s.careLinks.filter(
    (l) => !caregiverIds.includes(l.caregiverId) && !seniorIds.includes(l.seniorId),
  );
  s.partnerMemberships = s.partnerMemberships.filter(
    (m) => !partnerIds.includes(m.partnerId) && !seniorIds.includes(m.seniorId),
  );
  s.numbers = s.numbers.filter((n) => !seniorIds.includes(n.seniorId));
  s.consents = s.consents.filter((c) => !seniorIds.includes(c.seniorId));
  s.callRecords = s.callRecords.filter((c) => !seniorIds.includes(c.seniorId));
  s.subscriptions = s.subscriptions.filter(
    (sub) => sub.billingOwnerUserId !== userId && !(sub.seniorId && seniorIds.includes(sub.seniorId)),
  );
}

function fakeClient() {
  return {
  account: { findFirst: vi.fn(async () => ({ password: "hash" })) },
  careLink: {
    findMany: vi.fn(async (args: { where: { caregiverId?: string } }) =>
      db.s.careLinks
        .filter((l) => l.caregiverId === args.where.caregiverId)
        .map((l) => ({ seniorId: l.seniorId })),
    ),
    updateMany: vi.fn(
      async (args: { where: { caregiverId: string }; data: { active: boolean } }) => {
        linkUpdates.push({ caregiverId: args.where.caregiverId, active: args.data.active });
        for (const l of db.s.careLinks) {
          if (l.caregiverId === args.where.caregiverId) l.active = args.data.active;
        }
        return {};
      },
    ),
  },
  caregiverProfile: {
    findUnique: vi.fn(async (args: { where: { userId: string } }) =>
      db.s.caregiverProfiles.find((p) => p.userId === args.where.userId) ?? null,
    ),
  },
  partnerProfile: {
    findUnique: vi.fn(async (args: { where: { userId: string } }) =>
      db.s.partnerProfiles.find((p) => p.userId === args.where.userId) ?? null,
    ),
  },
  partnerMembership: {
    findMany: vi.fn(async (args: { where: { partnerId: string } }) =>
      db.s.partnerMemberships.filter((m) => m.partnerId === args.where.partnerId),
    ),
    updateMany: vi.fn(async (args: { where: { partnerId: string } }) => {
      for (const m of db.s.partnerMemberships) {
        if (m.partnerId === args.where.partnerId) m.active = false;
      }
      return {};
    }),
  },
  seniorProfile: {
    findUnique: vi.fn(async (args: { where: { userId: string } }) =>
      db.s.seniorProfiles.find((p) => p.userId === args.where.userId) ?? null,
    ),
    findMany: vi.fn(async () => []),
  },
  protectionNumber: {
    findMany: vi.fn(async (args: { where: { seniorId: { in: string[] } } }) =>
      db.s.numbers.filter((n) => args.where.seniorId.in.includes(n.seniorId)),
    ),
  },
  billingAccount: {
    findFirst: vi.fn(async () => {
      const userId = db.s.users[0];
      void userId;
      return null;
    }),
  },
  subscription: {
    updateMany: vi.fn(async () => ({})),
  },
  billingRetentionRecord: {
    createMany: vi.fn(async (args: { data: { stripeSubscriptionId: string }[] }) => {
      db.s.retention.push(...args.data.map((d) => ({ stripeSubscriptionId: d.stripeSubscriptionId })));
      return {};
    }),
  },
  user: {
    delete: vi.fn(async (args: { where: { id: string } }) => {
      if (failure.failTx) throw new Error("simulated transaction failure");
      cascadeDeleteUser(args.where.id);
      return {};
    }),
    deleteMany: vi.fn(async () => ({})),
  },
  };
}

vi.mock("@/lib/prisma", () => {
  const client = fakeClientFactory();
  return { prisma: client };
});

// Hoisted-safe factory: the mock above needs `fakeClient`, defined at module
// scope, so it is resolved lazily through this function declaration.
function fakeClientFactory() {
  const base = fakeClient();
  return {
    ...base,
    billingAccount: {
      findFirst: vi.fn(async (args: { where: { caregiver?: { userId: string }; partner?: { userId: string } } }) => {
        const ownerId = args.where.caregiver?.userId ?? args.where.partner?.userId;
        const subs = db.s.subscriptions.filter((x) => x.billingOwnerUserId === ownerId);
        return {
          stripeCustomerId: "cus_fake",
          subscriptions: subs.map((x) => ({
            stripeSubscriptionId: x.stripeSubscriptionId,
            state: x.state,
            monthlyPriceCents: 1000,
            createdAt: new Date(0),
          })),
        };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const snapshot = structuredClone(db.s);
      try {
        return await fn(fakeClient());
      } catch (error) {
        db.s = snapshot;
        throw error;
      }
    }),
  };
}

import { deleteMyAccount } from "./account-deletion";

const ME = "user_me";
const VALID_INPUT = { confirmationPhrase: "DELETE", currentPassword: "pw" } as const;

interface Scenario {
  role: TestRole;
  subCount: number;
  seniorCount: number;
  withData: boolean;
}

const buildState = (sc: Scenario): FakeState => {
  const s = emptyState();
  s.users.push(ME);
  s.roles[ME] = sc.role;
  if (sc.role === "caregiver") s.caregiverProfiles.push({ id: "cg_me", userId: ME });
  if (sc.role === "partner") s.partnerProfiles.push({ id: "pt_me", userId: ME });
  if (sc.role === "senior") {
    s.seniorProfiles.push({ id: "sen_me", userId: ME });
    s.numbers.push({ seniorId: "sen_me", signalwireId: "sw_me" });
    s.consents.push({ id: "con_me", seniorId: "sen_me" });
    s.callRecords.push({ id: "call_me", seniorId: "sen_me" });
  } else {
    for (let i = 0; i < sc.subCount; i++) {
      s.subscriptions.push({
        stripeSubscriptionId: `sub_${i}`,
        state: "active",
        billingOwnerUserId: ME,
        seniorId: null,
      });
    }
  }
  for (let i = 0; i < sc.seniorCount; i++) {
    const userId = `user_sen_${i}`;
    const id = `sen_${i}`;
    s.users.push(userId);
    s.roles[userId] = "senior";
    s.seniorProfiles.push({ id, userId });
    if (sc.withData) {
      s.consents.push({ id: `con_${i}`, seniorId: id });
      s.callRecords.push({ id: `call_${i}`, seniorId: id });
      s.callRecords.push({ id: `call_b_${i}`, seniorId: id });
    }
    if (sc.role === "caregiver") {
      s.careLinks.push({ id: `link_${i}`, caregiverId: "cg_me", seniorId: id, active: true });
    }
    if (sc.role === "partner") {
      s.partnerMemberships.push({ id: `pm_${i}`, partnerId: "pt_me", seniorId: id, active: true });
    }
  }
  return s;
};

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  role: fc.constantFrom<TestRole>("caregiver", "senior", "partner"),
  subCount: fc.integer({ min: 1, max: 3 }),
  seniorCount: fc.integer({ min: 0, max: 4 }),
  withData: fc.boolean(),
});

beforeEach(() => {
  vi.clearAllMocks();
  failure.failTx = false;
  linkUpdates.length = 0;
  authMock.api.getSession.mockResolvedValue({ user: { id: ME } });
  authMock.api.signOut.mockResolvedValue(undefined);
  stripeMock.cancelSubscription.mockResolvedValue(undefined);
  signalwireMock.releaseNumber.mockResolvedValue(undefined);
});

type FailureMode = "stripe" | "release" | "transaction";

const failureFor = (role: TestRole): fc.Arbitrary<FailureMode> =>
  fc.constantFrom<FailureMode>(
    "transaction",
    ...(role === "senior" ? (["release"] as const) : (["stripe"] as const)),
  );

describe("Property 9: a failed account deletion leaves the account fully intact", () => {
  // **Validates: Requirements 7.13, 7.17**
  it("keeps every row unchanged and writes no account_deleted audit event on any injected failure", async () => {
    await fc.assert(
      fc.asyncProperty(
        scenarioArb.chain((sc) => fc.tuple(fc.constant(sc), failureFor(sc.role), fc.nat(2))),
        async ([sc, mode, failAt]) => {
          vi.clearAllMocks();
          db.s = buildState(sc);
          failure.failTx = false;
          authMock.api.getSession.mockResolvedValue({ user: { id: ME } });
          authMock.api.signOut.mockResolvedValue(undefined);
          const before = structuredClone(db.s);

          if (mode === "stripe") {
            let calls = 0;
            stripeMock.cancelSubscription.mockImplementation(async () => {
              if (calls++ === Math.min(failAt, sc.subCount - 1)) {
                throw new stripeMock.BillingError("stripe down");
              }
            });
          } else {
            stripeMock.cancelSubscription.mockResolvedValue(undefined);
          }
          if (mode === "release") {
            signalwireMock.releaseNumber.mockRejectedValue(
              new signalwireMock.TelephonyError("signalwire down"),
            );
          } else {
            signalwireMock.releaseNumber.mockResolvedValue(undefined);
          }
          failure.failTx = mode === "transaction";

          const result = await deleteMyAccount(VALID_INPUT);

          expect(result.ok).toBe(false);
          expect(db.s).toEqual(before);
          expect(db.s.users).toContain(ME);
          expect(db.s.audit.some((a) => a.action === "account_deleted" && a.userId === ME)).toBe(
            false,
          );
          expect(authMock.api.signOut).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Property 10: successful Caregiver deletion preserves linked Seniors' own data", () => {
  // **Validates: Requirements 7.7**
  it("keeps each linked Senior's user, profile, consent and call records and leaves no active link", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          subCount: fc.integer({ min: 0, max: 3 }),
          seniorCount: fc.integer({ min: 1, max: 5 }),
        }),
        async ({ subCount, seniorCount }) => {
          vi.clearAllMocks();
          linkUpdates.length = 0;
          const sc: Scenario = { role: "caregiver", subCount, seniorCount, withData: true };
          db.s = buildState(sc);
          failure.failTx = false;
          authMock.api.getSession.mockResolvedValue({ user: { id: ME } });
          authMock.api.signOut.mockResolvedValue(undefined);
          stripeMock.cancelSubscription.mockResolvedValue(undefined);
          const seniorsBefore = structuredClone({
            users: db.s.users.filter((u) => u !== ME),
            profiles: db.s.seniorProfiles,
            consents: db.s.consents,
            callRecords: db.s.callRecords,
          });

          const result = await deleteMyAccount(VALID_INPUT);

          expect(result).toEqual({ ok: true });
          expect(db.s.users).not.toContain(ME);
          expect(db.s.audit.filter((a) => a.action === "account_deleted")).toHaveLength(1);
          expect({
            users: db.s.users,
            profiles: db.s.seniorProfiles,
            consents: db.s.consents,
            callRecords: db.s.callRecords,
          }).toEqual(seniorsBefore);
          // Links were deactivated before the Caregiver row went away.
          expect(linkUpdates).toEqual([{ caregiverId: "cg_me", active: false }]);
          expect(db.s.careLinks.every((l) => !l.active)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
