import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property test for the Care_Link authorization of the new Server Actions.
// Validates: Requirements 9.1, 9.2, 9.3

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

const dialCall = vi.fn();
vi.mock("@/lib/signalwire", () => ({ dialCall: (...args: unknown[]) => dialCall(...args) }));

const loadEscalationTarget = vi.fn();
vi.mock("@/lib/escalation", () => ({
  loadEscalationTarget: (...args: unknown[]) => loadEscalationTarget(...args),
}));

const seniorProfileUpdate = vi.fn();
const seniorProfileFindUnique = vi.fn();
const protectionNumberUpdateMany = vi.fn();
const transaction = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      update: (...args: unknown[]) => seniorProfileUpdate(...args),
      findUnique: (...args: unknown[]) => seniorProfileFindUnique(...args),
    },
    protectionNumber: {
      updateMany: (...args: unknown[]) => protectionNumberUpdateMany(...args),
    },
    $transaction: (...args: unknown[]) => transaction(...args),
  },
}));

const { savePersonalNumber } = await import("./personal-number");
const { sendTestCall } = await import("./test-call");
const { sendTestAlert } = await import("./test-alert");

const NUM_RUNS = 100;

type ActionResult = { ok: boolean; code?: string };
type ActionInput = { caregiverUserId: string; seniorId: string; personalNumber: string };

const actions: ReadonlyArray<readonly [string, (input: ActionInput) => Promise<ActionResult>]> = [
  ["savePersonalNumber", (input) => savePersonalNumber(input)],
  ["sendTestCall", ({ caregiverUserId, seniorId }) => sendTestCall({ caregiverUserId, seniorId })],
  [
    "sendTestAlert",
    ({ caregiverUserId, seniorId }) => sendTestAlert({ caregiverUserId, seniorId }),
  ],
];

const reasons = ["no_link", "revoked", "unknown_senior", "forbidden"] as const;

describe("Server Action authorization properties", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Feature: caregiver-dashboard-management, Property 15: Every new Server Action rejects any Senior with no active Care_Link to the acting Caregiver, with no write", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...actions),
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.string({ maxLength: 20 }),
        fc.constantFrom(...reasons),
        async ([, action], caregiverUserId, seniorId, personalNumber, reason) => {
          vi.clearAllMocks();
          assertCareLink.mockRejectedValue(new AuthorizationError(reason, "not linked"));

          const result = await action({ caregiverUserId, seniorId, personalNumber });

          expect(result.ok).toBe(false);
          expect(result.code).toBe("unauthorized");
          expect(assertCareLink).toHaveBeenCalledWith(caregiverUserId, seniorId);
          expect(dialCall).not.toHaveBeenCalled();
          expect(seniorProfileUpdate).not.toHaveBeenCalled();
          expect(protectionNumberUpdateMany).not.toHaveBeenCalled();
          expect(transaction).not.toHaveBeenCalled();
          expect(seniorProfileFindUnique).not.toHaveBeenCalled();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it.each(actions)("%s rejects an unlinked caregiver (example)", async (_name, action) => {
    assertCareLink.mockRejectedValue(new AuthorizationError("no_link", "not linked"));

    const result = await action({
      caregiverUserId: "user-1",
      seniorId: "senior-1",
      personalNumber: "+12025550100",
    });

    expect(result).toMatchObject({ ok: false, code: "unauthorized" });
    expect(dialCall).not.toHaveBeenCalled();
    expect(seniorProfileUpdate).not.toHaveBeenCalled();
  });
});
