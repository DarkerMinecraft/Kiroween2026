import {
  PROVISIONING_STATES,
  SENIOR_STATUSES,
  SUBSCRIPTION_STATES,
  type ProvisioningState,
  type SeniorStatus,
} from "@/lib/constants";
import type { SubscriptionStateInput } from "@/lib/screening";

export interface SeniorStatusInput {
  readonly forwardingActive: boolean;
  readonly provisioningState: ProvisioningState;
  readonly subscriptionState: SubscriptionStateInput;
}

/**
 * Derives the status badge. `needs_attention` (failed provisioning or past-due
 * subscription) wins, then `protected` (forwarding active), else
 * `setup_incomplete`.
 */
export const deriveSeniorStatus = (input: SeniorStatusInput): SeniorStatus => {
  if (
    input.provisioningState === PROVISIONING_STATES.failed ||
    input.subscriptionState === SUBSCRIPTION_STATES.pastDue
  ) {
    return SENIOR_STATUSES.needsAttention;
  }
  if (input.forwardingActive) return SENIOR_STATUSES.protected;
  return SENIOR_STATUSES.setupIncomplete;
};
