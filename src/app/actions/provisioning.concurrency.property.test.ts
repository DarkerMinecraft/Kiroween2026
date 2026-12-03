import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Concurrency and idempotence property tests for provisionProtectionNumber.
// SignalWire and the care-link check are mocked. Prisma is mocked with a small
// stateful in-memory table that models the atomic claim: `create` throws
// P2002 when the row exists and `updateMany` only matches when every `where`
// field still equals the stored value.

const assertCareLink = vi.fn<(caregiverUserId: string, seniorId: string) => Promise<void>>();

class AuthorizationError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "AuthorizationError";
    this.reason = reason;
  }
}

vi.mock("@/lib/authz", () => ({
  assertCareLink: (...args: [string, string]) => assertCareLink(...args),
  AuthorizationError,
}));

const purchaseNumber = vi.fn();
const configureInboundHandler = vi.fn();
const releaseNumber = vi.fn();

class TelephonyError extends Error {
  readonly operation: string;
  readonly status?: number;
  constructor(operation: string, message: string) {
    super(message);
    this.name = "TelephonyError";
    this.operation = operation;
  }
}

vi.mock("@/lib/signalwire", () => ({
  purchaseNumber: (...args: unknown[]) => purchaseNumber(...args),
  configureInboundHandler: (...args: unknown[]) => configureInboundHandler(...args),
  releaseNumber: (...args: unknown[]) => releaseNumber(...args),
  TelephonyError,
}));

interface Row {
  id: string;
  seniorId: string;
  e164Number: string;
  personalNumber: string;
  signalwireId: string | null;
  provisioningState: string;
  updatedAt: Date;
}

/** The in-memory ProtectionNumber table, keyed by seniorId (unique). */
const table = new Map<string, Row>();
let nextId = 1;
/** Per-run delay (ms) applied to DB reads, so call interleavings vary. */
let readDelays: number[] = [];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextReadDelay = () => (readDelays.length ? readDelays.shift()! : 0);

const pick = (row: Row, select?: Record<string, boolean>) => {
  if (!select) return { ...row };
  return Object.fromEntries(Object.keys(select).map((key) => [key, row[key as keyof Row]]));
};

const protectionNumber = {
  findUnique: async ({ where, select }: { where: { seniorId: string }; select?: Record<string, boolean> }) => {
    await sleep(nextReadDelay());
    const row = table.get(where.seniorId);
    return row ? pick(row, select) : null;
  },
  create: async ({ data }: { data: Partial<Row> & { seniorId: string } }) => {
    if (table.has(data.seniorId)) {
      throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    }
    const row: Row = {
      id: `prot-${nextId++}`,
      seniorId: data.seniorId,
      e164Number: data.e164Number ?? "",
      personalNumber: data.personalNumber ?? "",
      signalwireId: data.signalwireId ?? null,
      provisioningState: data.provisioningState ?? "none",
      updatedAt: new Date(),
    };
    table.set(row.seniorId, row);
    return { ...row };
  },
  updateMany: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
    const row = where.seniorId ? table.get(where.seniorId) : undefined;
    if (!row) return { count: 0 };
    const matches =
      (where.provisioningState === undefined || row.provisioningState === where.provisioningState) &&
      (where.updatedAt === undefined || row.updatedAt.getTime() === where.updatedAt.getTime());
    if (!matches) return { count: 0 };
    Object.assign(row, data, { updatedAt: new Date() });
    return { count: 1 };
  },
  upsert: async ({
    where,
    create,
    update,
    select,
  }: {
    where: { seniorId: string };
    create: Partial<Row> & { seniorId: string };
    update: Partial<Row>;
    select?: Record<string, boolean>;
  }) => {
    const row = table.get(where.seniorId);
    if (row) {
      Object.assign(row, update, { updatedAt: new Date() });
      return pick(row, select);
    }
    const created = await protectionNumber.create({ data: create });
    return pick(created as Row, select);
  },
};

vi.mock("@/lib/prisma", () => ({
  prisma: {
    protectionNumber,
    seniorProfile: { findUnique: vi.fn().mockResolvedValue({ personalNumber: "+14155559999" }) },
    subscription: { findFirst: vi.fn().mockResolvedValue({ id: "seat-1" }) },
    $transaction: vi.fn(),
  },
}));

const { provisionProtectionNumber } = await import("./provisioning");

const CAREGIVER_ID = "user-caregiver-1";
const SENIOR_ID = "senior-1";
const PERSONAL_NUMBER = "+14155559999";
const NUM_RUNS = 100;
const STALE_AGE_MS = 10 * 60 * 1000;

let purchaseCount = 0;
let purchaseDelays: number[] = [];

beforeEach(() => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "shared-secret");
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");

  assertCareLink.mockReset().mockResolvedValue(undefined);
  configureInboundHandler.mockReset().mockResolvedValue(undefined);
  releaseNumber.mockReset().mockResolvedValue(undefined);
  purchaseNumber.mockReset().mockImplementation(async () => {
    const n = ++purchaseCount;
    await sleep(purchaseDelays.length ? purchaseDelays.shift()! : 0);
    return { e164: `+1415555${String(1000 + n)}`, signalwireId: `pn-${n}` };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

type StartState = "none" | "provisioning-fresh" | "provisioning-stale" | "active" | "failed";

const seedState = (state: StartState) => {
  table.clear();
  purchaseCount = 0;
  purchaseNumber.mockClear();
  if (state === "none") return;
  const stateName = state.startsWith("provisioning") ? "provisioning" : state;
  table.set(SENIOR_ID, {
    id: `prot-${nextId++}`,
    seniorId: SENIOR_ID,
    e164Number: stateName === "active" ? "+14155550100" : `${stateName}:${SENIOR_ID}`,
    personalNumber: stateName === "failed" ? "" : PERSONAL_NUMBER,
    signalwireId: stateName === "active" ? "pn-existing" : null,
    provisioningState: stateName,
    updatedAt: new Date(state === "provisioning-stale" ? Date.now() - STALE_AGE_MS : Date.now()),
  });
};

const provision = () =>
  provisionProtectionNumber({
    caregiverUserId: CAREGIVER_ID,
    seniorId: SENIOR_ID,
    personalNumber: PERSONAL_NUMBER,
  });

const delay = fc.integer({ min: 0, max: 8 });
const delays = fc.array(delay, { minLength: 4, maxLength: 4 });

describe("Feature: senior-phone-number-provisioning, Property 13: Concurrent provisioning purchases at most one number", () => {
  it("two concurrent calls from none or failed buy at most one number", async () => {
    // **Validates: Requirements 3.7**
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<StartState>("none", "failed"),
        delays,
        delays,
        async (start, readD, purchaseD) => {
          seedState(start);
          readDelays = [...readD];
          purchaseDelays = [...purchaseD];

          const results = await Promise.all([provision(), provision()]);

          expect(purchaseCount).toBeLessThanOrEqual(1);
          expect(purchaseNumber.mock.calls.length).toBeLessThanOrEqual(1);
          expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(1);
          expect(table.size).toBe(1);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 17: Running provisioning twice in succession is idempotent", () => {
  it("leaves one record and at most one purchase from any starting state", async () => {
    // **Validates: Requirements 7.2**
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<StartState>("none", "provisioning-fresh", "provisioning-stale", "active", "failed"),
        delays,
        delays,
        async (start, readD, purchaseD) => {
          seedState(start);
          readDelays = [...readD];
          purchaseDelays = [...purchaseD];

          await provision();
          await provision();

          expect(table.size).toBe(1);
          expect(purchaseCount).toBeLessThanOrEqual(1);
          if (start === "active" || start === "provisioning-fresh") expect(purchaseCount).toBe(0);
          else expect(purchaseCount).toBe(1);
          expect(table.get(SENIOR_ID)?.provisioningState).toBe(
            start === "provisioning-fresh" ? "provisioning" : "active",
          );
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
