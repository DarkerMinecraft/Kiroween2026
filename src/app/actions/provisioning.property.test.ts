import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property test for provisionProtectionNumber area code validation.
// Prisma, the SignalWire wrapper and the care-link check are mocked, as in
// provisioning.test.ts.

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

const protectionNumber = {
  findUnique: vi.fn(),
  upsert: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
};
const seniorProfile = { update: vi.fn(), findUnique: vi.fn() };

vi.mock("@/lib/prisma", () => ({
  prisma: {
    protectionNumber,
    seniorProfile,
    subscription: { findFirst: vi.fn().mockResolvedValue({ id: "seat-1" }) },
    $transaction: vi.fn(),
  },
}));

const { provisionProtectionNumber } = await import("./provisioning");

const CAREGIVER_ID = "user-caregiver-1";
const SENIOR_ID = "senior-1";
const NUM_RUNS = 100;

beforeEach(() => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "shared-secret");
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");

  assertCareLink.mockResolvedValue(undefined);
  purchaseNumber.mockReset().mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-abc" });
  configureInboundHandler.mockReset().mockResolvedValue(undefined);
  protectionNumber.findUnique.mockReset().mockResolvedValue(null);
  protectionNumber.upsert.mockReset().mockResolvedValue({
    id: "prot-1",
    e164Number: "+14155550123",
    provisioningState: "active",
  });
  seniorProfile.findUnique.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const threeDigits = fc
  .array(fc.constantFrom(..."0123456789".split("")), { minLength: 3, maxLength: 3 })
  .map((digits) => digits.join(""));

// Non-empty (after trim) strings that are not exactly three ASCII digits.
const invalidAreaCode = fc
  .oneof(
    fc.string({ minLength: 1, maxLength: 12 }),
    fc.stringMatching(/^\d{1,2}$/),
    fc.stringMatching(/^\d{4,8}$/),
    fc.stringMatching(/^[a-z]{3}$/),
    fc.stringMatching(/^\d[a-z]\d$/),
  )
  .filter((value) => value.trim() !== "" && !/^\d{3}$/.test(value.trim()));

describe("Feature: caregiver-dashboard-management, Property 5: A 3-digit numeric area code is the only area code accepted before any provider call", () => {
  it("rejects every non-empty area code that is not exactly 3 digits before any provider call", async () => {
    // **Validates: Requirements 3.5**
    await fc.assert(
      fc.asyncProperty(invalidAreaCode, async (areaCode) => {
        purchaseNumber.mockClear();
        configureInboundHandler.mockClear();
        protectionNumber.upsert.mockClear();

        const result = await provisionProtectionNumber({
          caregiverUserId: CAREGIVER_ID,
          seniorId: SENIOR_ID,
          personalNumber: "+14155559999",
          areaCode,
        });

        expect(result).toMatchObject({ ok: false, code: "invalid_area_code" });
        expect(purchaseNumber).not.toHaveBeenCalled();
        expect(configureInboundHandler).not.toHaveBeenCalled();
        expect(protectionNumber.upsert).not.toHaveBeenCalled();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("accepts every 3-digit area code and passes it to the provider", async () => {
    // **Validates: Requirements 3.5**
    await fc.assert(
      fc.asyncProperty(threeDigits, async (areaCode) => {
        purchaseNumber.mockClear();

        const result = await provisionProtectionNumber({
          caregiverUserId: CAREGIVER_ID,
          seniorId: SENIOR_ID,
          personalNumber: "+14155559999",
          areaCode,
        });

        expect(result.ok).toBe(true);
        expect(purchaseNumber).toHaveBeenCalledTimes(1);
        expect(purchaseNumber).toHaveBeenCalledWith({ areaCode });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
