import fc from "fast-check";
import { afterEach, describe, it, expect, vi } from "vitest";

import { PROVISIONING_STATES, SUBSCRIPTION_STATES } from "@/lib/constants";

import { CHECKLIST_STEP_KEYS, deriveSetupChecklist } from "./setup-checklist";

// Feature: caregiver-dashboard-management, Property 8: The Setup_Checklist's Done/To-do marking always matches its defining predicate
// Validates: Requirements 5.1

const subscriptionStateArb = fc.constantFrom(null, ...Object.values(SUBSCRIPTION_STATES));
const provisioningStateArb = fc.constantFrom(...Object.values(PROVISIONING_STATES));
const trialFlagArb = fc.constantFrom(undefined, "true", "false", "TRUE", "1", "");
const personalNumberArb = fc.oneof(
  fc.constant(null),
  fc.constant(""),
  fc.stringMatching(/^\+1555\d{7}$/),
);

describe("Property 8: Setup_Checklist marking matches its predicate", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("marks each step done iff its own condition holds", () => {
    fc.assert(
      fc.property(
        personalNumberArb,
        provisioningStateArb,
        fc.boolean(),
        subscriptionStateArb,
        fc.integer({ min: 0, max: 5 }),
        trialFlagArb,
        (personalNumber, provisioningState, hasValidConsent, subscriptionState, count, flag) => {
          vi.stubEnv("TRIAL_FORWARDING", flag);

          const steps = deriveSetupChecklist({
            personalNumber,
            provisioningState,
            hasValidConsent,
            subscriptionState,
            contactNumberCount: count,
          });
          const isDone = (key: string) => steps.find((s) => s.key === key)?.status === "done";

          const subscriptionOk =
            subscriptionState === SUBSCRIPTION_STATES.active ||
            (subscriptionState === SUBSCRIPTION_STATES.trial && flag === "true");

          expect(steps.map((s) => s.key)).toEqual(Object.values(CHECKLIST_STEP_KEYS));
          expect(isDone(CHECKLIST_STEP_KEYS.personalNumber)).toBe(
            personalNumber !== null && personalNumber !== "",
          );
          expect(isDone(CHECKLIST_STEP_KEYS.protectionNumber)).toBe(
            provisioningState === PROVISIONING_STATES.active,
          );
          expect(isDone(CHECKLIST_STEP_KEYS.consent)).toBe(hasValidConsent);
          expect(isDone(CHECKLIST_STEP_KEYS.subscription)).toBe(subscriptionOk);
          expect(isDone(CHECKLIST_STEP_KEYS.contactNumber)).toBe(count > 0);
        },
      ),
      { numRuns: 200 },
    );
  });
});
