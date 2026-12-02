import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { PROVISIONING_STATES, SENIOR_STATUSES, SUBSCRIPTION_STATES } from "@/lib/constants";

import { deriveSeniorStatus } from "./senior-status";

// Feature: caregiver-dashboard-management, Property 14: The computed Senior status badge matches its precedence rule exactly
// Validates: Requirements 8.1, 8.2

const RUNS = 100;

const inputArb = fc.record({
  forwardingActive: fc.boolean(),
  provisioningState: fc.constantFrom(...Object.values(PROVISIONING_STATES)),
  subscriptionState: fc.constantFrom(...Object.values(SUBSCRIPTION_STATES), null, undefined),
});

describe("Feature: caregiver-dashboard-management, Property 14: The computed Senior status badge matches its precedence rule exactly", () => {
  it("matches the precedence rule and never returns another value", () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const expected =
          input.provisioningState === PROVISIONING_STATES.failed ||
          input.subscriptionState === SUBSCRIPTION_STATES.pastDue
            ? SENIOR_STATUSES.needsAttention
            : input.forwardingActive
              ? SENIOR_STATUSES.protected
              : SENIOR_STATUSES.setupIncomplete;

        const actual = deriveSeniorStatus(input);
        expect(actual).toBe(expected);
        expect(Object.values(SENIOR_STATUSES)).toContain(actual);
      }),
      { numRuns: RUNS },
    );
  });

  it("needs_attention wins even when forwarding is active", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.values(SUBSCRIPTION_STATES), null, undefined),
        (subscriptionState) => {
          expect(
            deriveSeniorStatus({
              forwardingActive: true,
              provisioningState: PROVISIONING_STATES.failed,
              subscriptionState,
            }),
          ).toBe(SENIOR_STATUSES.needsAttention);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
