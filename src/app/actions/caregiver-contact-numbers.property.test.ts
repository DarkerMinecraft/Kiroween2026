import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

/**
 * Property tests for the Caregiver_Contact_Number actions, run against a
 * stateful in-memory fake of the Prisma models. The fake models the
 * (caregiverId, e164Number) unique constraint, createdAt/id ordering, and
 * transaction rollback on throw.
 */

interface Row {
  id: string;
  caregiverId: string;
  e164Number: string;
  label: string | null;
  isPrimary: boolean;
  createdAt: Date;
}

interface Where {
  id?: string | { not: string };
  caregiverId?: string;
  isPrimary?: boolean;
}

const CAREGIVER_USER_ID = "user-1";
const CAREGIVER_ID = "cg-1";

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  nextId: 1,
  clock: 0,
}));

const matches = (row: Row, where: Where = {}): boolean => {
  if (where.caregiverId !== undefined && row.caregiverId !== where.caregiverId)
    return false;
  if (where.isPrimary !== undefined && row.isPrimary !== where.isPrimary)
    return false;
  if (typeof where.id === "string" && row.id !== where.id) return false;
  if (typeof where.id === "object" && row.id === where.id.not) return false;
  return true;
};

const sortRows = (rows: Row[]): Row[] =>
  [...rows].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );

const contactNumberModel = {
  findMany: async ({ where }: { where?: Where; orderBy?: unknown } = {}) =>
    sortRows(db.rows.filter((r) => matches(r, where))).map((r) => ({ ...r })),
  findFirst: async ({ where }: { where?: Where; orderBy?: unknown } = {}) => {
    const found = sortRows(db.rows.filter((r) => matches(r, where)))[0];
    return found ? { ...found } : null;
  },
  create: async ({
    data,
  }: {
    data: Pick<Row, "caregiverId" | "e164Number" | "label" | "isPrimary">;
  }) => {
    if (
      db.rows.some(
        (r) =>
          r.caregiverId === data.caregiverId &&
          r.e164Number === data.e164Number,
      )
    )
      throw Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
      });
    const row: Row = {
      ...data,
      id: `cn-${db.nextId++}`,
      createdAt: new Date(1_700_000_000_000 + db.clock++ * 1000),
    };
    db.rows.push(row);
    return { ...row };
  },
  updateMany: async ({
    where,
    data,
  }: {
    where?: Where;
    data: Partial<Row>;
  }) => {
    const hit = db.rows.filter((r) => matches(r, where));
    hit.forEach((r) => Object.assign(r, data));
    return { count: hit.length };
  },
  update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
    const row = db.rows.find((r) => r.id === where.id);
    if (!row) throw new Error("Record not found");
    Object.assign(row, data);
    return { ...row };
  },
  delete: async ({ where }: { where: { id: string } }) => {
    const index = db.rows.findIndex((r) => r.id === where.id);
    if (index < 0) throw new Error("Record not found");
    const [removed] = db.rows.splice(index, 1);
    return { ...removed };
  },
};

const prismaMock = vi.hoisted(() => ({}) as Record<string, unknown>);

vi.mock("@/lib/prisma", () => {
  Object.assign(prismaMock, {
    caregiverProfile: {
      findUnique: async ({ where }: { where: { userId: string } }) =>
        where.userId === "user-1" ? { id: "cg-1" } : null,
    },
    // No linked Seniors: family-contact syncing is covered in its own tests.
    careLink: { findMany: async () => [] },
    // Resolved lazily: the model is defined after this hoisted factory.
    caregiverContactNumber: new Proxy(
      {},
      { get: (_t, name: string) => (contactNumberModel as never)[name] },
    ),
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const snapshot = db.rows.map((r) => ({ ...r }));
      try {
        return await fn(prismaMock);
      } catch (error) {
        db.rows = snapshot;
        throw error;
      }
    },
  });
  return { prisma: prismaMock };
});

import {
  removeCaregiverContactNumber,
  saveCaregiverContactNumber,
  setPrimaryCaregiverContactNumber,
} from "./caregiver-contact-numbers";

// Fake, valid-looking US numbers (more than the cap of 5 so saves can overflow).
const NUMBER_POOL = [
  "+12025550101",
  "+12025550102",
  "+12025550103",
  "+12025550104",
  "+12025550105",
  "+12025550106",
  "+12025550107",
  "+12025550108",
] as const;

type Op =
  | { kind: "save"; numberIndex: number }
  | { kind: "setPrimary"; pick: number }
  | { kind: "remove"; pick: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant("save" as const),
    numberIndex: fc.nat({ max: NUMBER_POOL.length - 1 }),
  }),
  fc.record({ kind: fc.constant("setPrimary" as const), pick: fc.nat({ max: 20 }) }),
  fc.record({ kind: fc.constant("remove" as const), pick: fc.nat({ max: 20 }) }),
);

const opsArb = fc.array(opArb, { minLength: 1, maxLength: 30 });

const snapshotOwned = (): Row[] =>
  sortRows(db.rows.filter((r) => r.caregiverId === CAREGIVER_ID));

/** Picks an existing id by index, or an unknown id when the list is empty. */
const pickId = (pick: number): string => {
  const owned = snapshotOwned();
  return owned.length === 0 ? "cn-missing" : owned[pick % owned.length].id;
};

const runOp = async (op: Op) => {
  if (op.kind === "save")
    return saveCaregiverContactNumber({
      caregiverUserId: CAREGIVER_USER_ID,
      phoneNumber: NUMBER_POOL[op.numberIndex],
    });
  if (op.kind === "setPrimary")
    return setPrimaryCaregiverContactNumber({
      caregiverUserId: CAREGIVER_USER_ID,
      contactNumberId: pickId(op.pick),
    });
  return removeCaregiverContactNumber({
    caregiverUserId: CAREGIVER_USER_ID,
    contactNumberId: pickId(op.pick),
  });
};

const primaryCount = (rows: Row[]): number =>
  rows.filter((r) => r.isPrimary).length;

describe("caregiver contact numbers properties", () => {
  beforeEach(() => {
    db.rows = [];
    db.nextId = 1;
    db.clock = 0;
  });

  it("Feature: caregiver-dashboard-management, Property 9: never more than 5 numbers or more than one primary", async () => {
    // **Validates: Requirements 6.2, 6.8, 13.3**
    await fc.assert(
      fc.asyncProperty(opsArb, async (ops) => {
        db.rows = [];
        db.nextId = 1;
        db.clock = 0;
        for (const op of ops) {
          await runOp(op);
          const owned = snapshotOwned();
          expect(owned.length).toBeLessThanOrEqual(5);
          expect(primaryCount(owned)).toBeLessThanOrEqual(1);
          expect(new Set(owned.map((r) => r.e164Number)).size).toBe(
            owned.length,
          );
        }
      }),
      { numRuns: 150 },
    );
  });

  it("Feature: caregiver-dashboard-management, Property 10: set-primary clears every other primary", async () => {
    // **Validates: Requirements 6.8, 13.3**
    await fc.assert(
      fc.asyncProperty(
        opsArb,
        fc.nat({ max: 20 }),
        async (ops, pick) => {
          db.rows = [];
          db.nextId = 1;
          db.clock = 0;
          for (const op of ops) await runOp(op);

          const owned = snapshotOwned();
          if (owned.length === 0) return;
          const target = owned[pick % owned.length];

          const result = await setPrimaryCaregiverContactNumber({
            caregiverUserId: CAREGIVER_USER_ID,
            contactNumberId: target.id,
          });
          expect(result.ok).toBe(true);

          const after = snapshotOwned();
          expect(after.length).toBe(owned.length);
          expect(after.filter((r) => r.isPrimary).map((r) => r.id)).toEqual([
            target.id,
          ]);
        },
      ),
      { numRuns: 150 },
    );
  });

  it("Feature: caregiver-dashboard-management, Property 11: removing the primary promotes the oldest remaining number", async () => {
    // **Validates: Requirements 6.9, 13.3**
    await fc.assert(
      fc.asyncProperty(opsArb, async (ops) => {
        db.rows = [];
        db.nextId = 1;
        db.clock = 0;
        for (const op of ops) await runOp(op);

        const primary = snapshotOwned().find((r) => r.isPrimary);
        if (!primary) return;

        const result = await removeCaregiverContactNumber({
          caregiverUserId: CAREGIVER_USER_ID,
          contactNumberId: primary.id,
        });
        expect(result.ok).toBe(true);

        const after = snapshotOwned();
        expect(after.some((r) => r.id === primary.id)).toBe(false);
        if (after.length === 0) return;
        // `after` is ordered oldest first.
        expect(after.filter((r) => r.isPrimary).map((r) => r.id)).toEqual([
          after[0].id,
        ]);
      }),
      { numRuns: 150 },
    );
  });
});
