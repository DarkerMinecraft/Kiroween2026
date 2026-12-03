import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Self-contained example tests for Protection_Number provisioning (task 3.8).
// Validates: Requirements 6.3, 6.4, 7.1

const assertCareLink = vi.fn();
class AuthorizationError extends Error {}
vi.mock("@/lib/authz", () => ({
  assertCareLink: (...args: unknown[]) => assertCareLink(...args),
  AuthorizationError,
}));

const purchaseNumber = vi.fn();
const configureInboundHandler = vi.fn();
const releaseNumber = vi.fn();
class TelephonyError extends Error {
  readonly operation: string;
  readonly status?: number;
  constructor(operation: string, message: string, options?: { status?: number }) {
    super(message);
    this.name = "TelephonyError";
    this.operation = operation;
    this.status = options?.status;
  }
}
vi.mock("@/lib/signalwire", () => ({
  purchaseNumber: (...args: unknown[]) => purchaseNumber(...args),
  configureInboundHandler: (...args: unknown[]) => configureInboundHandler(...args),
  releaseNumber: (...args: unknown[]) => releaseNumber(...args),
  TelephonyError,
}));

const scheduleAutomaticProvisioning = vi.fn();
vi.mock("@/lib/schedule-provisioning", () => ({
  scheduleAutomaticProvisioning: (...args: unknown[]) => scheduleAutomaticProvisioning(...args),
}));

const protectionNumber = {
  findUnique: vi.fn(),
  create: vi.fn(),
  upsert: vi.fn(),
  updateMany: vi.fn(),
  delete: vi.fn(),
};
const subscription = { findFirst: vi.fn() };
const seniorProfile = { update: vi.fn(), findUnique: vi.fn() };
const $transaction = vi.fn(async (ops: unknown[]) => Promise.all(ops));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    protectionNumber,
    seniorProfile,
    subscription,
    $transaction: (...args: unknown[]) => $transaction(...(args as [unknown[]])),
  },
}));

const { provisionProtectionNumber, releaseProtectionNumber } = await import("./provisioning");

const params = {
  caregiverUserId: "caregiver-1",
  seniorId: "senior-1",
  personalNumber: "+14155559999",
};

beforeEach(() => {
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "fake-secret");
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");
  assertCareLink.mockReset().mockResolvedValue(undefined);
  purchaseNumber.mockReset();
  configureInboundHandler.mockReset().mockResolvedValue(undefined);
  releaseNumber.mockReset().mockResolvedValue(undefined);
  scheduleAutomaticProvisioning.mockReset();
  for (const fn of Object.values(protectionNumber)) fn.mockReset();
  protectionNumber.findUnique.mockResolvedValue(null);
  protectionNumber.create.mockResolvedValue({});
  protectionNumber.upsert.mockResolvedValue({
    id: "prot-1",
    e164Number: "+14155550123",
    provisioningState: "active",
  });
  protectionNumber.updateMany.mockResolvedValue({ count: 1 });
  subscription.findFirst.mockReset().mockResolvedValue({ id: "seat-1" });
  seniorProfile.update.mockReset();
  seniorProfile.findUnique.mockReset();
  $transaction.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("provisionProtectionNumber examples", () => {
  it("succeeds: purchases, configures, and returns the active number", async () => {
    purchaseNumber.mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-1" });

    const result = await provisionProtectionNumber(params);

    expect(result).toEqual({
      ok: true,
      data: {
        protectionNumberId: "prot-1",
        e164Number: "+14155550123",
        provisioningState: "active",
      },
    });
    expect(purchaseNumber).toHaveBeenCalledTimes(1);
    expect(configureInboundHandler).toHaveBeenCalledTimes(1);
    expect(releaseNumber).not.toHaveBeenCalled();
  });

  it("reports purchase failure and records a failed row with no Personal_Number", async () => {
    purchaseNumber.mockRejectedValue(new TelephonyError("purchase", "provider down"));

    const result = await provisionProtectionNumber(params);

    expect(result).toEqual({
      ok: false,
      code: "telephony_error",
      message: "Provisioning failed: provider down",
    });
    expect(configureInboundHandler).not.toHaveBeenCalled();
    expect(releaseNumber).not.toHaveBeenCalled();
    const arg = protectionNumber.upsert.mock.calls[0][0];
    expect(arg.update.provisioningState).toBe("failed");
    expect(arg.update.personalNumber).toBe("");
  });

  it("releases the purchased number when configuration fails", async () => {
    purchaseNumber.mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-1" });
    configureInboundHandler.mockRejectedValue(new TelephonyError("configure", "bad webhook"));

    const result = await provisionProtectionNumber(params);

    expect(result).toMatchObject({ ok: false, code: "telephony_error" });
    expect(releaseNumber).toHaveBeenCalledTimes(1);
    expect(releaseNumber).toHaveBeenCalledWith("pn-1");
    expect(protectionNumber.upsert.mock.calls[0][0].update.provisioningState).toBe("failed");
  });

  it("rejects when an active number already exists, without calling SignalWire", async () => {
    protectionNumber.findUnique.mockResolvedValue({
      provisioningState: "active",
      updatedAt: new Date(),
    });

    const result = await provisionProtectionNumber(params);

    expect(result).toMatchObject({ ok: false, code: "already_active" });
    expect(purchaseNumber).not.toHaveBeenCalled();
    expect(protectionNumber.upsert).not.toHaveBeenCalled();
  });

  it("rejects an invalid Personal_Number before any provider call", async () => {
    const result = await provisionProtectionNumber({ ...params, personalNumber: "not-a-number" });

    expect(result).toMatchObject({ ok: false, code: "invalid_personal_number" });
    expect(purchaseNumber).not.toHaveBeenCalled();
    expect(protectionNumber.create).not.toHaveBeenCalled();
  });

  it("buys only one number when two calls run concurrently", async () => {
    protectionNumber.create
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    purchaseNumber.mockResolvedValue({ e164: "+14155550123", signalwireId: "pn-1" });

    const [a, b] = await Promise.all([
      provisionProtectionNumber(params),
      provisionProtectionNumber(params),
    ]);

    expect(purchaseNumber).toHaveBeenCalledTimes(1);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const loser = a.ok ? b : a;
    expect(loser).toMatchObject({ ok: false, code: "provisioning_in_progress" });
  });

  it("surfaces a trial-mode rejection message verbatim in ActionResult.message", async () => {
    const trialMessage = "Trial accounts cannot purchase phone numbers";
    purchaseNumber.mockRejectedValue(new TelephonyError("purchase", trialMessage, { status: 403 }));

    const result = await provisionProtectionNumber(params);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("telephony_error");
      expect(result.message).toContain(trialMessage);
    }
  });
});

describe("releaseProtectionNumber examples", () => {
  it("releases without scheduling automatic provisioning or purchasing", async () => {
    protectionNumber.findUnique.mockResolvedValue({ id: "prot-1", signalwireId: "pn-1" });

    const result = await releaseProtectionNumber({
      caregiverUserId: params.caregiverUserId,
      seniorId: params.seniorId,
    });

    expect(result).toEqual({ ok: true });
    expect(releaseNumber).toHaveBeenCalledWith("pn-1");
    expect(scheduleAutomaticProvisioning).not.toHaveBeenCalled();
    expect(purchaseNumber).not.toHaveBeenCalled();
  });
});
