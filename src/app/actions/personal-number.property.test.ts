import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { normalizeToE164 } from "@/lib/phone";

// Property tests for savePersonalNumber.
// Validates: Requirements 1.4, 2.2, 2.3, 2.4; protection-number-direct-dial 4.5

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

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

// In-memory stand-in for the two rows the action writes.
const db = {
  seniorNumber: null as string | null,
  protectionNumber: null as string | null,
  hasActiveProtection: false,
  protectionE164: null as string | null,
  writes: 0,
};

const tx = {
  seniorProfile: {
    update: vi.fn(async ({ data }: { data: { personalNumber: string } }) => {
      db.seniorNumber = data.personalNumber;
      db.writes += 1;
    }),
  },
  protectionNumber: {
    updateMany: vi.fn(async ({ data }: { data: { personalNumber: string } }) => {
      if (db.hasActiveProtection) {
        db.protectionNumber = data.personalNumber;
        db.writes += 1;
      }
    }),
  },
};

vi.mock("@/lib/prisma", () => ({
  prisma: {
    protectionNumber: {
      findUnique: async () =>
        db.protectionE164 ? { e164Number: db.protectionE164 } : null,
    },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  },
}));

const { savePersonalNumber } = await import("./personal-number");

const NUM_RUNS = 100;
const base = { caregiverUserId: "user-1", seniorId: "senior-1" };

// Valid fake US numbers (NANP: area code and exchange start with 2-9).
const validNumber = fc
  .tuple(
    fc.integer({ min: 201, max: 989 }),
    fc.integer({ min: 201, max: 989 }),
    fc.integer({ min: 0, max: 9999 }),
    fc.constantFrom("e164", "national", "dashed", "plain"),
  )
  .map(([area, exch, line, style]) => {
    const l = String(line).padStart(4, "0");
    switch (style) {
      case "e164":
        return `+1${area}${exch}${l}`;
      case "national":
        return `(${area}) ${exch}-${l}`;
      case "dashed":
        return `${area}-${exch}-${l}`;
      default:
        return `${area}${exch}${l}`;
    }
  })
  .filter((s) => normalizeToE164(s, "US").ok);

const invalidNumber = fc.oneof(
  fc.constant(""),
  fc.stringMatching(/^[ \t]{1,6}$/),
  fc.stringMatching(/^[a-zA-Z]{1,12}$/),
  fc.stringMatching(/^[0-9]{1,5}$/),
  fc.stringMatching(/^[!@#%^&*()_=\-]{1,8}$/),
).filter((s) => !normalizeToE164(s, "US").ok);

beforeEach(() => {
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");
  assertCareLink.mockResolvedValue(undefined);
  db.seniorNumber = null;
  db.protectionNumber = null;
  db.hasActiveProtection = false;
  db.protectionE164 = null;
  db.writes = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("savePersonalNumber properties", () => {
  it("Feature: caregiver-dashboard-management, Property 1: invalid or empty Personal_Number is rejected and nothing is stored", async () => {
    await fc.assert(
      fc.asyncProperty(invalidNumber, fc.boolean(), async (input, active) => {
        db.seniorNumber = "+12125550100";
        db.protectionNumber = "+12125550100";
        db.hasActiveProtection = active;
        db.writes = 0;

        const result = await savePersonalNumber({ ...base, personalNumber: input });

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe("invalid_personal_number");
        expect(db.writes).toBe(0);
        expect(db.seniorNumber).toBe("+12125550100");
        expect(db.protectionNumber).toBe("+12125550100");
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Feature: caregiver-dashboard-management, Property 2: valid number is stored as normalizeToE164 output and re-saving is idempotent", async () => {
    await fc.assert(
      fc.asyncProperty(validNumber, async (input) => {
        db.seniorNumber = null;
        const expected = normalizeToE164(input, "US");
        if (!expected.ok) throw new Error("generator produced invalid number");

        const first = await savePersonalNumber({ ...base, personalNumber: input });
        expect(first).toEqual({ ok: true });
        expect(db.seniorNumber).toBe(expected.e164);

        const stored = db.seniorNumber;
        const second = await savePersonalNumber({ ...base, personalNumber: stored! });
        expect(second).toEqual({ ok: true });
        expect(db.seniorNumber).toBe(stored);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Feature: caregiver-dashboard-management, Property 3: with an active ProtectionNumber both copies are equal after save", async () => {
    await fc.assert(
      fc.asyncProperty(validNumber, async (input) => {
        db.seniorNumber = "+12125550100";
        db.protectionNumber = "+12125550100";
        db.hasActiveProtection = true;

        const result = await savePersonalNumber({ ...base, personalNumber: input });

        expect(result.ok).toBe(true);
        expect(db.protectionNumber).toBe(db.seniorNumber);
        expect(db.seniorNumber).not.toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Feature: protection-number-direct-dial, Property 7: a Personal_Number equal to the Protection_Number is rejected in any formatting, with no write", async () => {
    // Same fake number in many formattings: +, spaces, dashes, parentheses.
    const sameNumberFormatted = fc
      .tuple(
        fc.integer({ min: 201, max: 989 }),
        fc.integer({ min: 201, max: 989 }),
        fc.integer({ min: 0, max: 9999 }),
        fc.constantFrom("e164", "plusSpaced", "national", "dashed", "dotted", "plain", "plainOne"),
        fc.constantFrom("", " ", "  "),
      )
      .map(([area, exch, line, style, pad]) => {
        const l = String(line).padStart(4, "0");
        const e164 = `+1${area}${exch}${l}`;
        const variants: Record<string, string> = {
          e164,
          plusSpaced: `+1 ${area} ${exch} ${l}`,
          national: `(${area}) ${exch}-${l}`,
          dashed: `${area}-${exch}-${l}`,
          dotted: `${area}.${exch}.${l}`,
          plain: `${area}${exch}${l}`,
          plainOne: `1${area}${exch}${l}`,
        };
        return { e164, input: `${pad}${variants[style]}${pad}` };
      })
      .filter(({ e164, input }) => {
        const n = normalizeToE164(input, "US");
        return n.ok && n.e164 === e164;
      });

    await fc.assert(
      fc.asyncProperty(sameNumberFormatted, fc.boolean(), async ({ e164, input }, active) => {
        db.seniorNumber = "+12125550100";
        db.protectionNumber = "+12125550100";
        db.hasActiveProtection = active;
        db.protectionE164 = e164;
        db.writes = 0;
        tx.seniorProfile.update.mockClear();
        tx.protectionNumber.updateMany.mockClear();

        const result = await savePersonalNumber({ ...base, personalNumber: input });

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe("invalid_personal_number");
        expect(db.writes).toBe(0);
        expect(tx.seniorProfile.update).not.toHaveBeenCalled();
        expect(tx.protectionNumber.updateMany).not.toHaveBeenCalled();
        expect(db.seniorNumber).toBe("+12125550100");
        expect(db.protectionNumber).toBe("+12125550100");
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
