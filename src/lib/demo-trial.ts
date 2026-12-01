import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { isForwardingActive, isTrialForwardingEnabled } from "@/lib/screening";

/**
 * Demo-only: puts a Senior in the Trial_State and recomputes
 * `SeniorProfile.forwardingActive` through the Forwarding_Gate (Req 18.8,
 * 18.9, 18.11-18.14).
 *
 * Refuses (throws, changing nothing) unless `TRIAL_FORWARDING` is exactly
 * `"true"`. Creates a minimal Subscription row when the Senior has none.
 * `regateForwarding` lives in a `"use server"` file and is not exported, so the
 * gate is applied here directly through `isForwardingActive`.
 */
export const setSeniorTrial = async (
  seniorId: string,
): Promise<{ forwardingActive: boolean }> => {
  if (!isTrialForwardingEnabled()) {
    throw new Error(
      'Refusing to set Trial_State: TRIAL_FORWARDING must be exactly "true" (demo only).',
    );
  }

  const senior = await prisma.seniorProfile.findUnique({
    where: { id: seniorId },
    select: { id: true, consent: { select: { withdrawn: true } } },
  });
  if (!senior) throw new Error(`Senior not found: ${seniorId}`);

  await prisma.subscription.upsert({
    where: { seniorId },
    update: { state: SUBSCRIPTION_STATES.trial },
    create: {
      seniorId,
      stripeSubscriptionId: `demo-trial-${seniorId}`,
      state: SUBSCRIPTION_STATES.trial,
    },
  });

  const hasValidConsent = senior.consent !== null && !senior.consent.withdrawn;
  const forwardingActive = isForwardingActive({
    hasValidConsent,
    subscriptionState: SUBSCRIPTION_STATES.trial as SubscriptionState,
  });

  await prisma.seniorProfile.update({
    where: { id: seniorId },
    data: { forwardingActive },
  });

  return { forwardingActive };
};
