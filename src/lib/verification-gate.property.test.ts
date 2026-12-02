import fc from "fast-check";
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

const RUNS = { numRuns: 100 };
const gatedRole = fc.constantFrom("caregiver" as const, "partner" as const);
const userId = fc.string({ minLength: 1, maxLength: 24 });

beforeEach(() => vi.clearAllMocks());

describe("verification gate properties", () => {
  // Feature: registration-phone-email-verification, Property 19: The verification gate allows access only when both checks are true, and never on stale client state
  it("Property 19: allows access only when both flags are true, reading the DB every time", async () => {
    await fc.assert(
      fc.asyncProperty(
        userId,
        gatedRole,
        fc.array(fc.tuple(fc.boolean(), fc.boolean()), { minLength: 1, maxLength: 5 }),
        async (id, role, states) => {
          findUnique.mockReset();
          getActualRole.mockReset();
          getActualRole.mockResolvedValue({ status: "ok", userId: id, role });

          for (const [i, [emailVerified, phoneVerified]] of states.entries()) {
            // The database value changes between calls; no result may be cached.
            findUnique.mockResolvedValueOnce({ emailVerified, phoneVerified });
            const both = emailVerified && phoneVerified;

            const gate = await checkVerificationGate(id, role);
            expect(gate).toEqual({ status: both ? "verified" : "unverified" });
            expect(findUnique).toHaveBeenCalledTimes(i * 2 + 1);

            findUnique.mockResolvedValueOnce({ emailVerified, phoneVerified });
            const outcome = requireRole(role);
            if (both) await expect(outcome).resolves.toEqual({ userId: id, role });
            else await expect(outcome).rejects.toThrow("redirect:/verify");
            expect(findUnique).toHaveBeenCalledTimes(i * 2 + 2);
          }
        },
      ),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 20: Senior accounts are always exempt and never trigger a query
  it("Property 20: Seniors are always exempt with no query", async () => {
    await fc.assert(
      fc.asyncProperty(userId, fc.boolean(), fc.boolean(), async (id, emailVerified, phoneVerified) => {
        findUnique.mockReset();
        getActualRole.mockReset();
        findUnique.mockResolvedValue({ emailVerified, phoneVerified });
        getActualRole.mockResolvedValue({ status: "ok", userId: id, role: "senior" });

        expect(await checkVerificationGate(id, "senior")).toEqual({ status: "exempt" });
        await expect(requireRole("senior")).resolves.toEqual({ userId: id, role: "senior" });
        expect(findUnique).not.toHaveBeenCalled();
      }),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 21: A verification read failure always denies access
  it("Property 21: any read failure denies access", async () => {
    const failure = fc.oneof(
      fc.string().map((message) => ({ kind: "reject" as const, message })),
      fc.constant({ kind: "missing" as const, message: "" }),
    );
    await fc.assert(
      fc.asyncProperty(userId, gatedRole, failure, async (id, role, fail) => {
        findUnique.mockReset();
        getActualRole.mockReset();
        getActualRole.mockResolvedValue({ status: "ok", userId: id, role });
        const arrange = () =>
          fail.kind === "reject"
            ? findUnique.mockRejectedValue(new Error(fail.message))
            : findUnique.mockResolvedValue(null);

        arrange();
        expect(await checkVerificationGate(id, role)).toEqual({ status: "error" });

        arrange();
        const denied = requireRole(role);
        await expect(denied).rejects.toThrow("Something went wrong. Please try again.");
        // The thrown message never echoes the underlying failure.
        await denied.catch((e: Error) => {
          if (fail.message.length > 2) expect(e.message).not.toContain(fail.message);
        });
      }),
      RUNS,
    );
  });
});
