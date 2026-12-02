import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for sendTestAlert.
// Validates: Requirements 13.1, 7.2

const assertCareLink = vi.fn();
const seniorFindUnique = vi.fn();
const seniorUpdate = vi.fn();
const loadEscalationTarget = vi.fn();
const dialCall = vi.fn();

class AuthorizationError extends Error {}

vi.mock("@/lib/authz", () => ({
  assertCareLink: (...a: unknown[]) => assertCareLink(...a),
  AuthorizationError,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/log-redaction", () => ({ logError: vi.fn() }));
vi.mock("@/lib/escalation", () => ({
  loadEscalationTarget: (...a: unknown[]) => loadEscalationTarget(...a),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      findUnique: (...a: unknown[]) => seniorFindUnique(...a),
      update: (...a: unknown[]) => seniorUpdate(...a),
    },
  },
}));
vi.mock("@/lib/signalwire", () => ({ dialCall: (...a: unknown[]) => dialCall(...a) }));

const { sendTestAlert } = await import("./test-alert");

const input = { caregiverUserId: "user-1", seniorId: "senior-1" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "test-secret");
  assertCareLink.mockResolvedValue(undefined);
  seniorFindUnique.mockResolvedValue({
    lastTestAlertAt: null,
    protectionNumber: { e164Number: "+15125550000", provisioningState: "active" },
  });
  loadEscalationTarget.mockResolvedValue("+15125557777");
  dialCall.mockResolvedValue({ callId: "leg-1" });
});

describe("sendTestAlert", () => {
  it("dials the escalation target from the protection number and records the time", async () => {
    expect(await sendTestAlert(input)).toEqual({ ok: true });

    const params = dialCall.mock.calls[0][0];
    expect(params.from).toBe("+15125550000");
    expect(params.to).toBe("+15125557777");
    expect(seniorUpdate.mock.calls[0][0].data.lastTestAlertAt).toBeInstanceOf(Date);
  });

  it("returns unauthorized and places no call when there is no care link", async () => {
    assertCareLink.mockRejectedValue(new AuthorizationError("no link"));

    expect(await sendTestAlert(input)).toMatchObject({ ok: false, code: "unauthorized" });
    expect(dialCall).not.toHaveBeenCalled();
    expect(seniorUpdate).not.toHaveBeenCalled();
  });
});
