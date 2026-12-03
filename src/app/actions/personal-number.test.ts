import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for savePersonalNumber.
// Validates: Requirements 13.1, 7.2

const assertCareLink = vi.fn();
const seniorUpdate = vi.fn();
const protectionUpdateMany = vi.fn();
const protectionFindUnique = vi.fn();

class AuthorizationError extends Error {}

vi.mock("@/lib/authz", () => ({
  assertCareLink: (...a: unknown[]) => assertCareLink(...a),
  AuthorizationError,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const tx = {
    seniorProfile: { update: (...a: unknown[]) => seniorUpdate(...a) },
    protectionNumber: { updateMany: (...a: unknown[]) => protectionUpdateMany(...a) },
  };
  return {
    prisma: {
      protectionNumber: { findUnique: (...a: unknown[]) => protectionFindUnique(...a) },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

const { savePersonalNumber } = await import("./personal-number");

const input = { caregiverUserId: "user-1", seniorId: "senior-1", personalNumber: "(512) 555-0123" };

beforeEach(() => {
  vi.clearAllMocks();
  assertCareLink.mockResolvedValue(undefined);
  protectionFindUnique.mockResolvedValue(null);
});

describe("savePersonalNumber", () => {
  it("stores the normalized number on the senior and protection number for a linked caregiver", async () => {
    expect(await savePersonalNumber(input)).toEqual({ ok: true });
    expect(seniorUpdate).toHaveBeenCalledWith({
      where: { id: "senior-1" },
      data: { personalNumber: "+15125550123" },
    });
    expect(protectionUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("rejects a personal number equal to the protection number and writes nothing", async () => {
    protectionFindUnique.mockResolvedValue({ e164Number: "+15125550123" });

    expect(await savePersonalNumber(input)).toEqual({
      ok: false,
      code: "invalid_personal_number",
      message: "The personal number cannot be the protection number.",
    });
    expect(seniorUpdate).not.toHaveBeenCalled();
    expect(protectionUpdateMany).not.toHaveBeenCalled();
  });

  it("accepts a different personal number when a protection number exists", async () => {
    protectionFindUnique.mockResolvedValue({ e164Number: "+15125559999" });

    expect(await savePersonalNumber(input)).toEqual({ ok: true });
  });

  it("returns unauthorized and writes nothing when there is no care link", async () => {
    assertCareLink.mockRejectedValue(new AuthorizationError("no link"));

    const result = await savePersonalNumber(input);

    expect(result).toMatchObject({ ok: false, code: "unauthorized" });
    expect(seniorUpdate).not.toHaveBeenCalled();
    expect(protectionUpdateMany).not.toHaveBeenCalled();
  });
});
