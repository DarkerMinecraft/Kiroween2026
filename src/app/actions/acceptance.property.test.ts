import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property tests for legal acceptance.
// Validates: Requirements 3.3, 3.6, 3.8, 4.1, 4.3

interface Row {
  userId: string;
  legalVersion: string;
  documentSet: string;
  acceptedAt: Date;
}

const store: { rows: Row[]; audits: number; userId: string | null } = {
  rows: [],
  audits: 0,
  userId: "user-1",
};

const tx = {
  acceptanceRecord: {
    findUnique: async ({
      where,
    }: {
      where: { userId_legalVersion: { userId: string; legalVersion: string } };
    }) => {
      const k = where.userId_legalVersion;
      const r = store.rows.find(
        (x) => x.userId === k.userId && x.legalVersion === k.legalVersion,
      );
      return r ? { id: "id" } : null;
    },
    upsert: async ({
      where,
      create,
    }: {
      where: { userId_legalVersion: { userId: string; legalVersion: string } };
      create: Row;
    }) => {
      const k = where.userId_legalVersion;
      const exists = store.rows.some(
        (x) => x.userId === k.userId && x.legalVersion === k.legalVersion,
      );
      if (!exists) store.rows.push({ ...create });
    },
  },
};

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => (store.userId ? { user: { id: store.userId } } : null),
    },
  },
}));
vi.mock("@/lib/audit", () => ({
  recordAuditEvent: async () => {
    store.audits += 1;
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  },
}));

const { acceptCurrentLegalVersion } = await import("./acceptance");
const { LEGAL_LAST_UPDATED } = await import("@/lib/legal");
const { isCurrentLegalVersion } = await import("@/lib/legal-version");

const NUM_RUNS = 100;

const userIdArb = fc.stringMatching(/^[a-z0-9]{1,12}$/);
const versionArb = fc.stringMatching(/^[A-Za-z0-9 ,-]{1,24}$/);
const olderVersionArb = versionArb.filter((v) => v !== LEGAL_LAST_UPDATED);

beforeEach(() => {
  store.rows = [];
  store.audits = 0;
  store.userId = "user-1";
});

describe("Property 1: re-submitting acceptance for the same version is idempotent", () => {
  it("leaves exactly one record and one audit event for any user and repeat count", async () => {
    await fc.assert(
      fc.asyncProperty(userIdArb, fc.integer({ min: 2, max: 6 }), async (userId, times) => {
        store.rows = [];
        store.audits = 0;
        store.userId = userId;
        for (let i = 0; i < times; i++) {
          expect(await acceptCurrentLegalVersion()).toEqual({ ok: true });
        }
        const mine = store.rows.filter(
          (r) => r.userId === userId && r.legalVersion === LEGAL_LAST_UPDATED,
        );
        expect(mine).toHaveLength(1);
        expect(store.audits).toBe(1);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Property 2: acceptance records are append-only across version changes", () => {
  it("adds a new record for the live version and leaves earlier records unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(
        userIdArb,
        fc.uniqueArray(olderVersionArb, { minLength: 1, maxLength: 5 }),
        fc.date({ min: new Date("2020-01-01"), max: new Date("2025-01-01"), noInvalidDate: true }),
        async (userId, oldVersions, at) => {
          store.userId = userId;
          store.rows = oldVersions.map((v) => ({
            userId,
            legalVersion: v,
            documentSet: "terms_and_privacy",
            acceptedAt: at,
          }));
          const before = store.rows.map((r) => ({ ...r }));

          expect(await acceptCurrentLegalVersion()).toEqual({ ok: true });

          expect(store.rows).toHaveLength(before.length + 1);
          expect(store.rows.slice(0, before.length)).toEqual(before);
          expect(store.rows[before.length].legalVersion).toBe(LEGAL_LAST_UPDATED);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Property 3: current-acceptance detection matches the live Legal_Version exactly", () => {
  it("is true iff some record's version equals the live version", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(versionArb, fc.constant(LEGAL_LAST_UPDATED)), { maxLength: 8 }), (versions) => {
        const hasCurrent = versions.some((v) => isCurrentLegalVersion(v));
        expect(hasCurrent).toBe(versions.includes(LEGAL_LAST_UPDATED));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("rejects any version that differs from the live version, including near-misses", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          olderVersionArb,
          fc.constant(` ${LEGAL_LAST_UPDATED}`),
          fc.constant(`${LEGAL_LAST_UPDATED} `),
          fc.constant(`v${LEGAL_LAST_UPDATED}`),
          fc.constant(LEGAL_LAST_UPDATED.slice(0, -1)),
          fc.constant(""),
        ),
        (version) => {
          expect(isCurrentLegalVersion(version)).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );
    expect(isCurrentLegalVersion(LEGAL_LAST_UPDATED)).toBe(true);
  });
});
