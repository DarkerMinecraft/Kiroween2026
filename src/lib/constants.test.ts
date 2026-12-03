import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { isProvisioningStale, PROVISIONING_STALE_MS } from "./constants";

// Feature: senior-phone-number-provisioning, Property 11: Staleness is a pure function of elapsed time
// **Validates: Requirements 3.5**

const MIN_MS = Date.UTC(2000, 0, 1);
const MAX_MS = Date.UTC(2100, 0, 1);

describe("isProvisioningStale", () => {
  it("Feature: senior-phone-number-provisioning, Property 11: Staleness is a pure function of elapsed time", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MIN_MS, max: MAX_MS }),
        fc.integer({ min: -PROVISIONING_STALE_MS * 4, max: PROVISIONING_STALE_MS * 4 }),
        (updatedMs, elapsedMs) => {
          const updatedAt = new Date(updatedMs);
          const now = new Date(updatedMs + elapsedMs);
          expect(isProvisioningStale(updatedAt, now)).toBe(elapsedMs > PROVISIONING_STALE_MS);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("treats exactly 5 minutes as not stale and 5 minutes + 1 ms as stale", () => {
    const updatedAt = new Date(Date.UTC(2026, 0, 1));
    expect(isProvisioningStale(updatedAt, new Date(updatedAt.getTime() + PROVISIONING_STALE_MS))).toBe(false);
    expect(isProvisioningStale(updatedAt, new Date(updatedAt.getTime() + PROVISIONING_STALE_MS + 1))).toBe(true);
  });
});
