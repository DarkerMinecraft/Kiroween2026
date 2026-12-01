import { afterEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

import { isForwardingActive, type SubscriptionStateInput } from "@/lib/screening";
import { SUBSCRIPTION_STATES } from "@/lib/constants";

// Feature: live-call-protection, Property 9: The forwarding gate is exactly
// consent-valid AND (active OR trial-with-flag). For every combination of
// consent validity, subscription state (including none) and TRIAL_FORWARDING
// value, `isForwardingActive` returns `true` iff consent is valid and the state
// is active, or the state is trial and TRIAL_FORWARDING is exactly "true".
// This replaces senior-call-shield Property 5 (the TRIAL_FORWARDING-absent case).
//
// Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.7, 18.10, 20.7

// The full space of subscription states the gate accepts: every SUBSCRIPTION_STATES
// value plus the two no-subscription sentinels (null and undefined).
const subscriptionStateValues: readonly SubscriptionStateInput[] = [
  SUBSCRIPTION_STATES.active,
  SUBSCRIPTION_STATES.pastDue,
  SUBSCRIPTION_STATES.canceled,
  SUBSCRIPTION_STATES.incomplete,
  SUBSCRIPTION_STATES.trial,
  null,
  undefined,
];

// TRIAL_FORWARDING values: unset, the exact enabling value, and other values.
const trialForwardingValues: readonly (string | undefined)[] = [
  undefined,
  "true",
  "TRUE",
  "True",
  "false",
  "1",
  "",
  " true",
];

const expectedGate = (
  hasValidConsent: boolean,
  subscriptionState: SubscriptionStateInput,
  trialForwarding: string | undefined,
): boolean =>
  hasValidConsent &&
  (subscriptionState === SUBSCRIPTION_STATES.active ||
    (subscriptionState === SUBSCRIPTION_STATES.trial && trialForwarding === "true"));

const stubTrialForwarding = (value: string | undefined) => {
  if (value === undefined) vi.stubEnv("TRIAL_FORWARDING", undefined as unknown as string);
  else vi.stubEnv("TRIAL_FORWARDING", value);
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Property 9: forwarding gate is consent-valid AND (active OR trial-with-flag)", () => {
  it("leaves trial inactive for TRIAL_FORWARDING values other than exactly \"true\"", () => {
    const notExactlyTrue = fc.constantFrom<string | undefined>(
      undefined,
      "TRUE",
      "True",
      "1",
      "",
      "false",
      " true",
    );
    fc.assert(
      fc.property(fc.boolean(), notExactlyTrue, (hasValidConsent, trialForwarding) => {
        stubTrialForwarding(trialForwarding);
        expect(
          isForwardingActive({ hasValidConsent, subscriptionState: SUBSCRIPTION_STATES.trial }),
        ).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("returns true exactly when consent holds and (active or trial with the flag)", () => {
    const hasValidConsentArb = fc.boolean();
    const subscriptionStateArb = fc.constantFrom(...subscriptionStateValues);
    const trialForwardingArb = fc.constantFrom(...trialForwardingValues);

    fc.assert(
      fc.property(
        hasValidConsentArb,
        subscriptionStateArb,
        trialForwardingArb,
        (hasValidConsent, subscriptionState, trialForwarding) => {
        stubTrialForwarding(trialForwarding);
        const expected = expectedGate(hasValidConsent, subscriptionState, trialForwarding);

        expect(isForwardingActive({ hasValidConsent, subscriptionState })).toBe(expected);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("covers every consent/subscription-state combination at least once", () => {
    // Exhaustive enumeration of the finite input space (2 consent values x 7
    // subscription states x 8 TRIAL_FORWARDING values) as a direct companion to the
    // randomized property above.
    for (const hasValidConsent of [true, false]) {
      for (const subscriptionState of subscriptionStateValues) {
        for (const trialForwarding of trialForwardingValues) {
          stubTrialForwarding(trialForwarding);
          const expected = expectedGate(hasValidConsent, subscriptionState, trialForwarding);
          expect(isForwardingActive({ hasValidConsent, subscriptionState })).toBe(expected);
        }
      }
    }
  });
});
