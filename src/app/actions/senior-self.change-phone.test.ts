import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, prismaMock } = vi.hoisted(() => {
  const prismaMock = {
    seniorProfile: { findUnique: vi.fn(), update: vi.fn() },
    protectionNumber: { updateMany: vi.fn() },
    user: { findFirst: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  };
  const authMock = { api: { getSession: vi.fn() } };
  return { authMock, prismaMock };
});

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/signalwire", () => ({ dialCall: vi.fn() }));
vi.mock("@/lib/verification-service", () => ({
  createPhoneVerificationForUser: vi.fn(async () => ({ ok: true })),
}));

import { createPhoneVerificationForUser } from "@/lib/verification-service";
import { changeMyPhoneNumber } from "./senior-self";

beforeEach(() => {
  vi.clearAllMocks();
  authMock.api.getSession.mockResolvedValue({ user: { id: "u1" } });
  prismaMock.seniorProfile.findUnique.mockResolvedValue({
    id: "s1",
    protectionNumber: { e164Number: "+14155550100" },
  });
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.$transaction.mockImplementation(
    async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
  );
});

describe("changeMyPhoneNumber", () => {
  it("saves the number for the session senior, marks it unverified and texts a code", async () => {
    const result = await changeMyPhoneNumber("(415) 555-0123");
    expect(result).toEqual({ ok: true, codeSent: true });
    expect(prismaMock.seniorProfile.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { personalNumber: "+14155550123" },
    });
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { verificationPhoneNumber: "+14155550123", phoneVerified: false },
    });
    expect(createPhoneVerificationForUser).toHaveBeenCalledWith("u1", "+14155550123");
  });

  it("rejects an invalid number without writing", async () => {
    const result = await changeMyPhoneNumber("not a number");
    expect(result.ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("rejects the senior's own protection number", async () => {
    const result = await changeMyPhoneNumber("+14155550100");
    expect(result.ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a number another account has verified", async () => {
    prismaMock.user.findFirst.mockResolvedValue({ id: "other" });
    const result = await changeMyPhoneNumber("+14155550123");
    expect(result.ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a signed-out caller and a non-senior session", async () => {
    authMock.api.getSession.mockResolvedValue(null);
    expect((await changeMyPhoneNumber("+14155550123")).ok).toBe(false);
    authMock.api.getSession.mockResolvedValue({ user: { id: "u1" } });
    prismaMock.seniorProfile.findUnique.mockResolvedValue(null);
    expect((await changeMyPhoneNumber("+14155550123")).ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
