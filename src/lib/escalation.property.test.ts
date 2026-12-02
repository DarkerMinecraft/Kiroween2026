import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { resolveEscalationTarget, type EscalationCandidate } from "@/lib/escalation";

// Feature: caregiver-dashboard-management, Property 13: The resolved
// Escalation_Target follows the defined precedence exactly.
//
// Validates: Requirements 7.1, 7.2, 7.3, 7.4, 13.2
//
// Precedence: Primary_Family_Contact; else the primary number of the
// earliest-linked caregiver that has one; else null.

const fakeNumber = fc.integer({ min: 0, max: 9999 }).map((n) => `+1555555${String(n).padStart(4, "0")}`);

// Distinct createdAt values so the "earliest" candidate is unambiguous.
const candidates = fc
  .uniqueArray(fc.integer({ min: 0, max: 4_000_000_000 }), { minLength: 0, maxLength: 8 })
  .chain((times) =>
    fc.tuple(...times.map(() => fc.option(fakeNumber, { nil: null }))).map((numbers) =>
      times.map(
        (t, i): EscalationCandidate => ({
          careLinkCreatedAt: new Date(t * 1000),
          primaryContactNumber: numbers[i] ?? null,
        }),
      ),
    ),
  );

const primaryFamily = fc.option(fakeNumber, { nil: null });

describe("Feature: caregiver-dashboard-management, Property 13: The resolved Escalation_Target follows the defined precedence exactly", () => {
  it("returns the family contact, else earliest caregiver primary number, else null", () => {
    fc.assert(
      fc.property(primaryFamily, candidates, (family, list) => {
        const result = resolveEscalationTarget(family, list);

        if (family) {
          expect(result).toBe(family);
          return;
        }
        const withNumber = list.filter((c) => c.primaryContactNumber);
        if (withNumber.length === 0) {
          expect(result).toBeNull();
          return;
        }
        const earliest = withNumber.reduce((a, b) =>
          b.careLinkCreatedAt.getTime() < a.careLinkCreatedAt.getTime() ? b : a,
        );
        expect(result).toBe(earliest.primaryContactNumber);
      }),
      { numRuns: 200 },
    );
  });

  it("is independent of candidate ordering", () => {
    fc.assert(
      fc.property(candidates, (list) => {
        const reversed = [...list].reverse();
        expect(resolveEscalationTarget(null, reversed)).toBe(resolveEscalationTarget(null, list));
      }),
      { numRuns: 100 },
    );
  });
});
