/**
 * Prepaid seats (`src/lib/billing-seats.ts`).
 *
 * A Caregiver pays for protection through Stripe Checkout before any Senior
 * exists. The paid Stripe subscription is stored as a seat: a `Subscription`
 * row owned by the Caregiver's Billing_Account with no `seniorId` yet. Adding a
 * Senior consumes one seat by writing that Senior's id onto the row.
 *
 * {@link recordPaidCheckout} is idempotent by Stripe subscription id, so the
 * success-page redirect and the `checkout.session.completed` webhook can both
 * call it for the same session without creating two seats.
 */
import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { isForwardingActive } from "@/lib/screening";
import type { PaidCheckoutSession } from "@/lib/stripe";

/** Result of recording a paid Checkout session. */
export type RecordCheckoutResult =
  | { readonly ok: true; readonly outcome: "seat_created" | "senior_subscribed" | "already_recorded" }
  | { readonly ok: false; readonly reason: "unknown_account" | "wrong_caregiver" | "invalid_senior" };

/** Where to find the Family_Plan price snapshot shown in the dashboard. */
const priceSnapshotCents = (): number | null => {
  const raw = process.env.STRIPE_FAMILY_PRICE_CENTS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  return Number.parseInt(raw, 10);
};

/** Re-derives and stores `SeniorProfile.forwardingActive` for one Senior. */
const regateForwarding = async (seniorId: string): Promise<void> => {
  const senior = await prisma.seniorProfile.findUnique({
    where: { id: seniorId },
    select: {
      consent: { select: { withdrawn: true } },
      subscription: { select: { state: true } },
    },
  });
  if (!senior) return;
  const forwardingActive = isForwardingActive({
    hasValidConsent: senior.consent !== null && !senior.consent.withdrawn,
    subscriptionState: (senior.subscription?.state ?? null) as SubscriptionState | null,
  });
  await prisma.seniorProfile.update({ where: { id: seniorId }, data: { forwardingActive } });
};

/**
 * Stores a paid Checkout session as a prepaid seat, or as the subscription of
 * an existing Senior when the session names one.
 *
 * `expectedCaregiverId` is passed by the success page so one Caregiver cannot
 * claim another's session by editing the URL. The webhook omits it and relies
 * on the `caregiverId` Mabel stamped into the session metadata.
 */
export const recordPaidCheckout = async (
  paid: PaidCheckoutSession,
  expectedCaregiverId?: string,
): Promise<RecordCheckoutResult> => {
  if (!paid.caregiverId) return { ok: false, reason: "unknown_account" };
  if (expectedCaregiverId && expectedCaregiverId !== paid.caregiverId) {
    return { ok: false, reason: "wrong_caregiver" };
  }
  const account = await prisma.billingAccount.findUnique({
    where: { caregiverId: paid.caregiverId },
    select: { id: true, stripeCustomerId: true },
  });
  if (!account || account.stripeCustomerId !== paid.stripeCustomerId) {
    return { ok: false, reason: "unknown_account" };
  }
  const existing = await prisma.subscription.findUnique({
    where: { stripeSubscriptionId: paid.stripeSubscriptionId },
    select: { id: true },
  });
  if (existing) return { ok: true, outcome: "already_recorded" };

  if (paid.seniorId) {
    const link = await prisma.careLink.findFirst({
      where: { caregiverId: paid.caregiverId, seniorId: paid.seniorId, active: true },
      select: { id: true },
    });
    if (!link) return { ok: false, reason: "invalid_senior" };
    await prisma.subscription.upsert({
      where: { seniorId: paid.seniorId },
      create: {
        seniorId: paid.seniorId,
        billingAccountId: account.id,
        stripeSubscriptionId: paid.stripeSubscriptionId,
        state: paid.state,
        monthlyPriceCents: priceSnapshotCents(),
      },
      update: {
        billingAccountId: account.id,
        stripeSubscriptionId: paid.stripeSubscriptionId,
        state: paid.state,
        monthlyPriceCents: priceSnapshotCents(),
      },
    });
    await regateForwarding(paid.seniorId);
    return { ok: true, outcome: "senior_subscribed" };
  }

  try {
    await prisma.subscription.create({
      data: {
        billingAccountId: account.id,
        stripeSubscriptionId: paid.stripeSubscriptionId,
        state: paid.state,
        monthlyPriceCents: priceSnapshotCents(),
      },
    });
  } catch (error) {
    // A concurrent call (redirect and webhook) created the same seat first.
    const raced = await prisma.subscription.findUnique({
      where: { stripeSubscriptionId: paid.stripeSubscriptionId },
      select: { id: true },
    });
    if (raced) return { ok: true, outcome: "already_recorded" };
    throw error;
  }
  return { ok: true, outcome: "seat_created" };
};

/** Where clause for the Caregiver's paid, unassigned seats. */
const availableSeatWhere = (caregiverUserId: string) => ({
  seniorId: null,
  partnerId: null,
  state: SUBSCRIPTION_STATES.active,
  billingAccount: { caregiver: { userId: caregiverUserId } },
});

/** Counts paid seats the Caregiver has not assigned to a Senior yet. */
export const countAvailableSeats = async (caregiverUserId: string): Promise<number> =>
  prisma.subscription.count({ where: availableSeatWhere(caregiverUserId) });

/** Returns the id of one unassigned paid seat, or `null` when there is none. */
export const findAvailableSeatId = async (caregiverUserId: string): Promise<string | null> => {
  const seat = await prisma.subscription.findFirst({
    where: availableSeatWhere(caregiverUserId),
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return seat?.id ?? null;
};

/**
 * Assigns a seat to a Senior. The `seniorId: null` guard makes the claim atomic,
 * so two simultaneous adds cannot use the same seat. Returns `false` when the
 * seat was already taken.
 */
export const assignSeatToSenior = async (seatId: string, seniorId: string): Promise<boolean> => {
  const { count } = await prisma.subscription.updateMany({
    where: { id: seatId, seniorId: null, partnerId: null },
    data: { seniorId },
  });
  if (count === 0) return false;
  await regateForwarding(seniorId);
  return true;
};
