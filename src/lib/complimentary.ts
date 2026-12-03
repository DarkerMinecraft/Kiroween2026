/**
 * Subscriptions with no Stripe subscription behind them.
 *
 * - `comp_…`: a free seat given from the Mabel Admin console. It is stored like
 *   a prepaid seat (see billing-seats.ts) but nothing is ever billed.
 * - `demo-trial-…`: a trial created by `npm run set-trial` (see demo-trial.ts).
 *
 * Stripe has never heard of these ids, so every Stripe call made for them
 * fails. Code that cancels, reads or retains Stripe subscriptions must skip them.
 */

export const COMPLIMENTARY_SUBSCRIPTION_PREFIX = "comp_";
export const DEMO_TRIAL_SUBSCRIPTION_PREFIX = "demo-trial-";

/** True for a free seat given by an admin. */
export const isComplimentarySubscription = (stripeSubscriptionId: string): boolean =>
  stripeSubscriptionId.startsWith(COMPLIMENTARY_SUBSCRIPTION_PREFIX);

/** True when the id names a real Stripe subscription that Stripe bills. */
export const isBilledByStripe = (stripeSubscriptionId: string): boolean =>
  !isComplimentarySubscription(stripeSubscriptionId) &&
  !stripeSubscriptionId.startsWith(DEMO_TRIAL_SUBSCRIPTION_PREFIX);
