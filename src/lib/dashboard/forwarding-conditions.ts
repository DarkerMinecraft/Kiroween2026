import { isForwardingActive, type SubscriptionStateInput } from "@/lib/screening";

/** Names of the Forwarding_Gate conditions that can be unmet. */
export const UNMET_CONDITIONS = {
  consent: "consent",
  subscription: "subscription",
} as const;

/** One of the {@link UNMET_CONDITIONS} values. */
export type UnmetCondition = (typeof UNMET_CONDITIONS)[keyof typeof UNMET_CONDITIONS];

/**
 * Lists the Forwarding_Gate conditions that are not met. The subscription clause
 * is evaluated through {@link isForwardingActive} itself (with consent held
 * true), so this stays the exact inverse of the gate. The result is empty
 * exactly when the gate is active.
 */
export const deriveUnmetConditions = (
  hasValidConsent: boolean,
  subscriptionState: SubscriptionStateInput,
): UnmetCondition[] => {
  const unmet: UnmetCondition[] = [];
  if (!hasValidConsent) unmet.push(UNMET_CONDITIONS.consent);
  if (!isForwardingActive({ hasValidConsent: true, subscriptionState })) {
    unmet.push(UNMET_CONDITIONS.subscription);
  }
  return unmet;
};
