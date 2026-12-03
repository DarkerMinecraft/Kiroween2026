import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property tests for the purchase / configure / failure paths of
// provisionProtectionNumber. Prisma, the SignalWire wrapper and the care-link
// check are mocked, as in provisioning.property.test.ts.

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
const PERSONAL_NUMBER = "+14155559999";
const DEFAULT_AREA_CODE = "415";
const NUM_RUNS = 100;
const NO_NUMBER_MESSAGE = "No purchasable numbers found";

beforeEach(() => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "shared-secret");
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");

  assertCareLink.mockResolvedValue(undefined);
  purchaseNumber.mockReset().mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-abc" });
  configureInboundHandler.mockReset().mockResolvedValue(undefined);
  releaseNumber.mockReset().mockResolvedValue(undefined);
  protectionNumber.findUnique.mockReset().mockResolvedValue(null);
  protectionNumber.create.mockReset().mockResolvedValue(undefined);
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

const digits = (length: number) =>
  fc
    .array(fc.constantFrom(..."0123456789".split("")), { minLength: length, maxLength: length })
    .map((chars) => chars.join(""));

const areaCode = digits(3);
const idText = fc.stringMatching(/^[a-z0-9]{4,12}$/);
// Valid US numbers: real area codes keep libphonenumber's strict validation happy.
const e164 = fc
  .tuple(fc.constantFrom("415", "212", "303", "617", "206", "312"), digits(4))
  .map(([area, tail]) => `+1${area}555${tail}`);
const messageText = fc.stringMatching(/^[a-zA-Z ]{1,30}$/);

const provision = (extra: { areaCode?: string } = {}) =>
  provisionProtectionNumber({
    caregiverUserId: CAREGIVER_ID,
    seniorId: SENIOR_ID,
    personalNumber: PERSONAL_NUMBER,
    ...extra,
  });

describe("Feature: senior-phone-number-provisioning, Property 6: Area code defaulting", () => {
  it("passes the supplied 3-digit area code to the purchase step", async () => {
    // **Validates: Requirements 1.6**
    await fc.assert(
      fc.asyncProperty(areaCode, async (code) => {
        purchaseNumber.mockClear();
        const result = await provision({ areaCode: code });
        expect(result.ok).toBe(true);
        expect(purchaseNumber).toHaveBeenCalledTimes(1);
        expect(purchaseNumber).toHaveBeenCalledWith({ areaCode: code });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("passes the configured default area code when none is supplied", async () => {
    // **Validates: Requirements 1.6**
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(undefined, "", "   "), async (blank) => {
        purchaseNumber.mockClear();
        const result = await provision(blank === undefined ? {} : { areaCode: blank });
        expect(result.ok).toBe(true);
        expect(purchaseNumber).toHaveBeenCalledTimes(1);
        expect(purchaseNumber).toHaveBeenCalledWith({ areaCode: DEFAULT_AREA_CODE });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 7: A successful purchase and configuration yields a fully populated active record", () => {
  it("upserts an active record populated from the purchase result", async () => {
    // **Validates: Requirements 2.3**
    await fc.assert(
      fc.asyncProperty(e164, idText, e164, async (purchasedE164, signalwireId, personalNumber) => {
        purchaseNumber.mockReset().mockResolvedValue({ e164: purchasedE164, signalwireId });
        configureInboundHandler.mockClear();
        protectionNumber.upsert.mockReset().mockResolvedValue({
          id: "prot-1",
          e164Number: purchasedE164,
          provisioningState: "active",
        });
        const result = await provisionProtectionNumber({
          caregiverUserId: CAREGIVER_ID,
          seniorId: SENIOR_ID,
          personalNumber,
        });

        expect(result.ok).toBe(true);
        expect(configureInboundHandler).toHaveBeenCalledTimes(1);
        expect(configureInboundHandler.mock.calls[0][0]).toBe(signalwireId);
        expect(protectionNumber.upsert).toHaveBeenCalledTimes(1);
        const args = protectionNumber.upsert.mock.calls[0][0];
        for (const data of [args.create, args.update]) {
          expect(data.e164Number).toBe(purchasedE164);
          expect(data.signalwireId).toBe(signalwireId);
          expect(data.personalNumber).toMatch(/^\+\d{11}$/);
          expect(data.provisioningState).toBe("active");
        }
        expect(releaseNumber).not.toHaveBeenCalled();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 8: Area-code search failure triggers exactly one unrestricted fallback search", () => {
  it("retries once without an area code when the area has no numbers", async () => {
    // **Validates: Requirements 2.5**
    await fc.assert(
      fc.asyncProperty(areaCode, fc.boolean(), async (code, fallbackSucceeds) => {
        purchaseNumber.mockReset();
        releaseNumber.mockClear();
        purchaseNumber.mockRejectedValueOnce(new TelephonyError("purchase", NO_NUMBER_MESSAGE));
        if (fallbackSucceeds) {
          purchaseNumber.mockResolvedValueOnce({ e164: "+14155550123", signalwireId: "pn-fb" });
        } else {
          // A second miss must not trigger a third search.
          purchaseNumber.mockRejectedValue(new TelephonyError("purchase", NO_NUMBER_MESSAGE));
        }

        const result = await provision({ areaCode: code });

        expect(purchaseNumber).toHaveBeenCalledTimes(2);
        expect(purchaseNumber).toHaveBeenNthCalledWith(1, { areaCode: code });
        expect(purchaseNumber).toHaveBeenNthCalledWith(2, {});
        expect(result.ok).toBe(fallbackSucceeds);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 9: A configuration failure after a successful purchase releases the number", () => {
  it("releases the purchased number exactly once with the purchased id", async () => {
    // **Validates: Requirements 2.6**
    await fc.assert(
      fc.asyncProperty(idText, messageText, async (signalwireId, message) => {
        purchaseNumber.mockReset().mockResolvedValue({ e164: "+14155550123", signalwireId });
        configureInboundHandler.mockReset().mockRejectedValue(new TelephonyError("configure", message));
        releaseNumber.mockReset().mockResolvedValue(undefined);

        const result = await provision();

        expect(result).toMatchObject({ ok: false, code: "telephony_error" });
        expect(releaseNumber).toHaveBeenCalledTimes(1);
        expect(releaseNumber).toHaveBeenCalledWith(signalwireId);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Feature: senior-phone-number-provisioning, Property 10: Any SignalWire failure yields a failed record with no Personal_Number", () => {
  const expectFailedRecord = () => {
    expect(protectionNumber.upsert).toHaveBeenCalledTimes(1);
    const args = protectionNumber.upsert.mock.calls[0][0];
    for (const data of [args.create, args.update]) {
      expect(data.provisioningState).toBe("failed");
      expect(data.personalNumber).toBe("");
    }
  };

  it("records a failed state with an empty personalNumber when purchase fails", async () => {
    // **Validates: Requirements 3.1**
    await fc.assert(
      fc.asyncProperty(messageText, async (message) => {
        purchaseNumber.mockReset().mockRejectedValue(new TelephonyError("purchase", message));
        protectionNumber.upsert.mockClear();

        const result = await provision();

        expect(result).toMatchObject({ ok: false, code: "telephony_error" });
        expectFailedRecord();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("records a failed state with an empty personalNumber when configure fails", async () => {
    // **Validates: Requirements 3.1**
    await fc.assert(
      fc.asyncProperty(messageText, async (message) => {
        purchaseNumber.mockReset().mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-abc" });
        configureInboundHandler.mockReset().mockRejectedValue(new TelephonyError("configure", message));
        protectionNumber.upsert.mockClear();

        const result = await provision();

        expect(result).toMatchObject({ ok: false, code: "telephony_error" });
        expectFailedRecord();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
