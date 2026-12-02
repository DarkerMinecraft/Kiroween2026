import { beforeEach, describe, expect, it, vi } from "vitest";

// Feature: registration-phone-email-verification. All values are fake.
// Validates: Requirements 4.2, 4.3, 4.5, 4.6, 4.7

const { findUnique, getActualRole } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  getActualRole: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique } } }));
vi.mock("@/lib/session-role", () => ({ getActualRole }));

import { requireRole } from "./require-role";
import { checkVerificationGate } from "./verification-gate";

beforeEach(() => vi.clearAllMocks());

describe("checkVerificationGate", () => {
  it("exempts Seniors without querying", async () => {
    expect(await checkVerificationGate("u1", "senior")).toEqual({ status: "exempt" });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it.each([
    [true, true, "verified"],
    [true, false, "unverified"],
    [false, true, "unverified"],
    [false, false, "unverified"],
  ])("email=%s phone=%s -> %s", async (emailVerified, phoneVerified, status) => {
    findUnique.mockResolvedValue({ emailVerified, phoneVerified });
    expect(await checkVerificationGate("u1", "caregiver")).toEqual({ status });
    expect(await checkVerificationGate("u1", "partner")).toEqual({ status });
  });

  it("returns error when the database fails", async () => {
    findUnique.mockRejectedValue(new Error("db down"));
    expect(await checkVerificationGate("u1", "caregiver")).toEqual({ status: "error" });
  });
});

describe("requireRole", () => {
  it("redirects signed-out users to login", async () => {
    getActualRole.mockResolvedValue({ status: "signed_out" });
    await expect(requireRole("caregiver")).rejects.toThrow("redirect:/login?session=expired");
  });

  it("redirects a different role to /post-auth", async () => {
    getActualRole.mockResolvedValue({ status: "ok", userId: "u1", role: "senior" });
    await expect(requireRole("caregiver")).rejects.toThrow("redirect:/post-auth");
  });

  it("redirects unverified accounts to /verify", async () => {
    getActualRole.mockResolvedValue({ status: "ok", userId: "u1", role: "caregiver" });
    findUnique.mockResolvedValue({ emailVerified: true, phoneVerified: false });
    await expect(requireRole("caregiver")).rejects.toThrow("redirect:/verify");
  });

  it("allows verified accounts", async () => {
    getActualRole.mockResolvedValue({ status: "ok", userId: "u1", role: "partner" });
    findUnique.mockResolvedValue({ emailVerified: true, phoneVerified: true });
    await expect(requireRole("partner")).resolves.toEqual({ userId: "u1", role: "partner" });
  });

  it("lets Seniors through without a query", async () => {
    getActualRole.mockResolvedValue({ status: "ok", userId: "u1", role: "senior" });
    await expect(requireRole("senior")).resolves.toEqual({ userId: "u1", role: "senior" });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("denies access with the generic message when the gate errors", async () => {
    getActualRole.mockResolvedValue({ status: "ok", userId: "u1", role: "caregiver" });
    findUnique.mockRejectedValue(new Error("db down"));
    await expect(requireRole("caregiver")).rejects.toThrow(
      "Something went wrong. Please try again.",
    );
  });
});
