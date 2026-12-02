import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for sendTestCall.
// Validates: Requirements 13.1, 7.2

const assertCareLink = vi.fn();
const seniorFindUnique = vi.fn();
const seniorUpdate = vi.fn();
const dialCall = vi.fn();

class AuthorizationError extends Error {}

vi.mock("@/lib/authz", () => ({
  assertCareLink: (...a: unknown[]) => assertCareLink(...a),
  AuthorizationError,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/log-redaction", () => ({ logError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      findUnique: (...a: unknown[]) => seniorFindUnique(...a),
      update: (...a: unknown[]) => seniorUpdate(...a),
    },
  },
}));
vi.mock("@/lib/signalwire", () => ({ dialCall: (...a: unknown[]) => dialCall(...a) }));

const { sendTestCall } = await import("./test-call");

const input = { caregiverUserId: "user-1", seniorId: "senior-1" };

const activeSenior = () => ({
  id: "senior-1",
  personalNumber: "+15125559999",
  lastTestCallAt: null,
  protectionNumber: {
    e164Number: "+15125550000",
    personalNumber: "+15125559999",
    provisioningState: "active",
  },
  consent: { withdrawn: false },
  subscription: { state: "active" },
  partnerMembership: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TRIAL_FORWARDING", "false");
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "test-secret");
  assertCareLink.mockResolvedValue(undefined);
  seniorFindUnique.mockResolvedValue(activeSenior());
  dialCall.mockResolvedValue({ callId: "leg-1" });
});

describe("sendTestCall", () => {
  it("dials the personal number from the protection number and records the time", async () => {
    expect(await sendTestCall(input)).toEqual({ ok: true });

    const params = dialCall.mock.calls[0][0];
    expect(params.from).toBe("+15125550000");
    expect(params.to).toBe("+15125559999");
    expect(seniorUpdate.mock.calls[0][0].data.lastTestCallAt).toBeInstanceOf(Date);
  });

  it("returns unauthorized and places no call when there is no care link", async () => {
    assertCareLink.mockRejectedValue(new AuthorizationError("no link"));

    expect(await sendTestCall(input)).toMatchObject({ ok: false, code: "unauthorized" });
    expect(seniorFindUnique).not.toHaveBeenCalled();
    expect(dialCall).not.toHaveBeenCalled();
  });
});
