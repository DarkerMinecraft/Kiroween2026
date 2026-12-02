import fc from "fast-check";
import { afterEach, describe, it, expect, vi } from "vitest";

import { SUBSCRIPTION_STATES } from "@/lib/constants";
import { isForwardingActive } from "@/lib/screening";

import { deriveUnmetConditions } from "./forwarding-conditions";

// Feature: caregiver-dashboard-management, Property 6: The unmet Forwarding_Gate conditions listed are exactly the gate's false sub-conditions
// Validates: Requirements 4.2

const subscriptionStateArb = fc.constantFrom(
  null,
  ...Object.values(SUBSCRIPTION_STATES),
);
const trialFlagArb = fc.constantFrom(undefined, "true", "false", "TRUE", "1", "");

describe("Property 6: unmet Forwarding_Gate conditions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("lists exactly the false sub-conditions of the gate", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        subscriptionStateArb,
        trialFlagArb,
        (hasValidConsent, subscriptionState, trialFlag) => {
          if (trialFlag === undefined) vi.stubEnv("TRIAL_FORWARDING", undefined);
          else vi.stubEnv("TRIAL_FORWARDING", trialFlag);

          const unmet = deriveUnmetConditions(hasValidConsent, subscriptionState);
          const subscriptionOk = isForwardingActive({
            hasValidConsent: true,
            subscriptionState,
          });

          expect(unmet.includes("consent")).toBe(!hasValidConsent);
          expect(unmet.includes("subscription")).toBe(!subscriptionOk);
          expect(new Set(unmet).size).toBe(unmet.length);
          expect(unmet.length === 0).toBe(
            isForwardingActive({ hasValidConsent, subscriptionState }),
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});
