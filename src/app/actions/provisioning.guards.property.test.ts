import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Guard properties for provisionProtectionNumber. Prisma, the SignalWire
// wrapper and the care-link check are mocked, as in provisioning.property.test.ts.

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
const subscription = { findFirst: vi.fn() };

vi.mock("@/lib/prisma", () => ({
  prisma: {
    protectionNumber,
    seniorProfile,
    subscription,
    $transaction: vi.fn(),
  },
}));

const { provisionProtectionNumber } = await import("./provisioning");

const CAREGIVER_ID = "user-caregiver-1";
const SENIOR_ID = "senior-1";
const NUM_RUNS = 100;
const VALID_PERSONAL = "+14155559999";

const resetMocks = () => {
  assertCareLink.mockReset().mockResolvedValue(undefined);
  purchaseNumber.mockReset().mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-abc" });
  configureInboundHandler.mockReset().mockResolvedValue(undefined);
  releaseNumber.mockReset().mockResolvedValue(undefined);
  protectionNumber.findUnique.mockReset().mockResolvedValue(null);
  protectionNumber.create.mockReset().mockResolvedValue({ id: "prot-1" });
  protectionNumber.updateMany.mockReset().mockResolvedValue({ count: 1 });
  protectionNumber.update.mockReset();
  protectionNumber.delete.mockReset();
  protectionNumber.upsert.mockReset().mockResolvedValue({
    id: "prot-1",
    e164Number: "+14155550123",
    provisioningState: "active",
  });
  seniorProfile.findUnique.mockReset().mockResolvedValue({ personalNumber: VALID_PERSONAL });
  subscription.findFirst.mockReset().mockResolvedValue({ id: "seat-1" });
};

beforeEach(() => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "shared-secret");
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");
  resetMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const writeMocks = () => [
  protectionNumber.create,
  protectionNumber.updateMany,
  protectionNumber.update,
  protectionNumber.upsert,
  protectionNumber.delete,
];

const expectNoWrites = () => {
  for (const mock of writeMocks()) expect(mock).not.toHaveBeenCalled();
  expect(seniorProfile.update).not.toHaveBeenCalled();
};

const provisionArgs = (personalNumber?: string) => ({
  caregiverUserId: CAREGIVER_ID,
  seniorId: SENIOR_ID,
  personalNumber,
});

// A row the action may claim: nothing, failed, or a stale provisioning row.
const claimableRow = fc.oneof(
  fc.constant(null),
  fc.constant({ provisioningState: "failed", updatedAt: new Date() }),
  fc.integer({ min: 6 * 60 * 1000, max: 24 * 60 * 60 * 1000 }).map((age) => ({
    provisioningState: "provisioning",
    updatedAt: new Date(Date.now() - age),
  })),
);

describe("Feature: senior-phone-number-provisioning, Property 2: Provisioning state is set before the SignalWire purchase call", () => {
  it("writes the provisioning state strictly before purchaseNumber is invoked", async () => {
    // **Validates: Requirements 1.2**
    await fc.assert(
      fc.asyncProperty(claimableRow, async (row) => {
        resetMocks();
        protectionNumber.findUnique.mockResolvedValue(row);

        const result = await provisionProtectionNumber(provisionArgs(VALID_PERSONAL));

        expect(result.ok).toBe(true);
        expect(purchaseNumber).toHaveBeenCalled();
        const claim = row ? protectionNumber.updateMany : protectionNumber.create;
        expect(claim).toHaveBeenCalledTimes(1);
        const claimData = (claim.mock.calls[0][0] as { data: { provisioningState: string } }).data;
        expect(claimData.provisioningState).toBe("provisioning");
        expect(claim.mock.invocationCallOrder[0]).toBeLessThan(
          purchaseNumber.mock.invocationCallOrder[0],
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// Strings that cannot be phone numbers: letters/spaces only, or too few digits.
const invalidPersonalNumber = fc.oneof(
  fc.constant(""),
  fc.stringMatching(/^[a-zA-Z ]{0,12}$/),
  fc.stringMatching(/^\d{1,4}$/),
);

describe("Feature: senior-phone-number-provisioning, Property 4: Invalid Personal_Number blocks the purchase and leaves state unchanged", () => {
  it("makes no purchase and no state write for any invalid Personal_Number", async () => {
    // **Validates: Requirements 1.4**
    await fc.assert(
      fc.asyncProperty(claimableRow, invalidPersonalNumber, async (row, invalid) => {
        resetMocks();
        protectionNumber.findUnique.mockResolvedValue(row);

        const result = await provisionProtectionNumber(provisionArgs(invalid));

        expect(result).toMatchObject({ ok: false, code: "invalid_personal_number" });
        expect(purchaseNumber).not.toHaveBeenCalled();
        expectNoWrites();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 5: An existing active number is never replaced", () => {
  it("never purchases or writes when the number is already active", async () => {
    // **Validates: Requirements 1.5**
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^\+1[2-9]\d{9}$/),
        fc.option(fc.stringMatching(/^\d{3}$/), { nil: undefined }),
        async (e164Number, areaCode) => {
          resetMocks();
          protectionNumber.findUnique.mockResolvedValue({
            provisioningState: "active",
            e164Number,
            updatedAt: new Date(),
          });

          const result = await provisionProtectionNumber({
            ...provisionArgs(VALID_PERSONAL),
            areaCode,
          });

          expect(result).toMatchObject({ ok: false, code: "already_active" });
          expect(purchaseNumber).not.toHaveBeenCalled();
          expectNoWrites();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 12: A fresh in-progress provisioning blocks a concurrent purchase", () => {
  it("makes no purchase when a provisioning row is under 5 minutes old", async () => {
    // **Validates: Requirements 3.6**
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 4 * 60 * 1000 }), async (ageMs) => {
        resetMocks();
        protectionNumber.findUnique.mockResolvedValue({
          provisioningState: "provisioning",
          updatedAt: new Date(Date.now() - ageMs),
        });

        const result = await provisionProtectionNumber(provisionArgs(VALID_PERSONAL));

        expect(result).toMatchObject({ ok: false, code: "provisioning_in_progress" });
        expect(purchaseNumber).not.toHaveBeenCalled();
        expectNoWrites();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 16: A Senior without a seat or active subscription is never provisioned", () => {
  it("rejects and never purchases when no seat or subscription exists", async () => {
    // **Validates: Requirements 6.2**
    await fc.assert(
      fc.asyncProperty(claimableRow, async (row) => {
        resetMocks();
        protectionNumber.findUnique.mockResolvedValue(row);
        subscription.findFirst.mockResolvedValue(null);

        const result = await provisionProtectionNumber(provisionArgs(VALID_PERSONAL));

        expect(result).toMatchObject({ ok: false, code: "no_active_seat" });
        expect(purchaseNumber).not.toHaveBeenCalled();
        expectNoWrites();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
