"use server";

/**
 * Settings-side subscription actions (Req 8-11, 13).
 *
 * The acting User is always derived from the Better Auth session. Ownership of
 * a Subscription is checked against the signed-in User's own Billing_Account
 * before any Stripe call (Req 9.7). Stripe remains the system of record: on a
 * {@link BillingError} local data is left unchanged (Req 9.6, 10.4). Local
 * `state` is never written here; only the display fields `cancelAtPeriodEnd`
 * and `periodEndAt` are, and the webhook reconciler owns `state` (Req 9.4).
 */

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";
import { recordAuditEvent } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { isBilledByStripe, isComplimentarySubscription } from "@/lib/complimentary";
import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/lib/constants";
import { sendCancellationEmail } from "@/lib/cancellation-email";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import {
  BillingError,
  createBillingPortalSession,
  resumeScheduledCancellation,
  retrieveSubscriptionPeriodEnd,
  scheduleCancelAtPeriodEnd,
} from "@/lib/stripe";

/** One row of the Settings billing overview (Req 8.3). */
export interface SubscriptionSettingsSummary {
  /** Local `Subscription.id`. */
  readonly subscriptionId: string;
  readonly plan: "family" | "partner";
  readonly monthlyPriceCents: number | null;
  readonly state: SubscriptionState;
  readonly cancelAtPeriodEnd: boolean;
  readonly periodEndAt: Date | null;
  /** Assigned Senior's display name, "Unassigned seat" for a prepaid seat, null for Partner. */
  readonly assignedSeniorLabel: string | null;
  /** Partner billed quantity. */
  readonly quantity: number | null;
  /** True when the Stripe period-end read failed (Req 8.8). */
  readonly periodEndUnavailable: boolean;
  /** A free seat given by an admin (`comp_…`): never billed. */
  readonly freeSeat: boolean;
  /** False for free seats and demo trials, which have no Stripe subscription to cancel or resume. */
  readonly billedByStripe: boolean;
}

export type BillingFailureCode =
  | "not_signed_in"
  | "not_authorized"
  | "already_canceled"
  | "billing_failed"
  | "not_billed";

/** Outcome of {@link cancelMySubscription}. */
export type CancelMySubscriptionResult =
  | {
      readonly ok: true;
      readonly status: "scheduled" | "already_scheduled" | "already_canceled";
      readonly periodEndAt: Date | null;
    }
  | { readonly ok: false; readonly code: BillingFailureCode; readonly message: string };

/** Outcome of {@link resumeMySubscription}. */
export type ResumeMySubscriptionResult =
  | { readonly ok: true; readonly status: "resumed" | "not_scheduled" }
  | { readonly ok: false; readonly code: BillingFailureCode; readonly message: string };

/** Outcome of {@link openBillingPortal}. */
export type OpenBillingPortalResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly message: string };

const SETTINGS_PATH = "/settings";
const NOT_SIGNED_IN_MESSAGE = "Please sign in to continue.";
const NOT_AUTHORIZED_MESSAGE = "You do not have access to this subscription.";
const BILLING_NOT_CHANGED_MESSAGE = "Billing failed. Your subscription was not changed.";
const PORTAL_UNAVAILABLE_MESSAGE =
  "The billing portal is unavailable right now. Please try again later.";
const UNASSIGNED_SEAT_LABEL = "Unassigned seat";
const NOT_BILLED_MESSAGE =
  "This plan isn't billed, so there's nothing to cancel. Contact support if you want it removed.";

/** States from which a cancellation may be scheduled (Req 9.1). */
const CANCELABLE_STATES: readonly string[] = [
  SUBSCRIPTION_STATES.active,
  SUBSCRIPTION_STATES.trial,
  SUBSCRIPTION_STATES.pastDue,
];
/** States whose period end is worth re-reading from Stripe. */
const PERIOD_END_READ_STATES = CANCELABLE_STATES;

interface SessionUser {
  readonly id: string;
  readonly email: string;
}

const getSessionUser = async (): Promise<SessionUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  return session ? { id: session.user.id, email: session.user.email } : null;
};

/** The public base URL for return links, without a trailing slash. */
const resolveBaseUrl = (): string | null => {
  const raw = process.env.BETTER_AUTH_URL || process.env.APP_BASE_URL;
  return raw ? raw.replace(/\/+$/, "") : null;
};

/**
 * Loads a Subscription only when its Billing_Account belongs to `userId`
 * (as Caregiver or Partner). Returns `null` for a missing or foreign row, so
 * callers cannot tell the two apart.
 */
const findOwnedSubscription = async (userId: string, subscriptionId: string) =>
  prisma.subscription.findFirst({
    where: {
      id: subscriptionId,
      billingAccount: {
        OR: [{ caregiver: { userId } }, { partner: { userId } }],
      },
    },
    select: {
      id: true,
      stripeSubscriptionId: true,
      state: true,
      cancelAtPeriodEnd: true,
      periodEndAt: true,
    },
  });

/**
 * Lists the Subscriptions on the signed-in User's own Billing_Account only
 * (Req 8.1, 8.2, 8.7). Reads each live subscription's period end from Stripe
 * best effort; a failure falls back to local data with `periodEndUnavailable`
 * set (Req 8.8). Returns an empty list when signed out or without an account.
 */
export const listMySubscriptions = async (): Promise<SubscriptionSettingsSummary[]> => {
  try {
    const user = await getSessionUser();
    if (!user) return [];

    const account = await prisma.billingAccount.findFirst({
      where: { OR: [{ caregiver: { userId: user.id } }, { partner: { userId: user.id } }] },
      select: {
        caregiverId: true,
        subscriptions: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            stripeSubscriptionId: true,
            state: true,
            monthlyPriceCents: true,
            quantity: true,
            cancelAtPeriodEnd: true,
            periodEndAt: true,
            seniorId: true,
            senior: {
              select: {
                user: { select: { name: true } },
                preferences: { select: { displayName: true } },
              },
            },
          },
        },
      },
    });
    if (!account) return [];

    const isCaregiver = account.caregiverId !== null;

    return await Promise.all(
      account.subscriptions.map(async (subscription): Promise<SubscriptionSettingsSummary> => {
        let periodEndAt = subscription.periodEndAt;
        let periodEndUnavailable = false;
        const billedByStripe = isBilledByStripe(subscription.stripeSubscriptionId);
        // Free seats and demo trials have nothing in Stripe to read.
        if (billedByStripe && PERIOD_END_READ_STATES.includes(subscription.state)) {
          try {
            const live = await retrieveSubscriptionPeriodEnd(subscription.stripeSubscriptionId);
            if (live) periodEndAt = live;
          } catch (error) {
            if (!(error instanceof BillingError)) throw error;
            periodEndUnavailable = true;
          }
        }

        const assignedSeniorLabel = isCaregiver
          ? subscription.senior
            ? subscription.senior.preferences?.displayName?.trim() ||
              subscription.senior.user.name
            : UNASSIGNED_SEAT_LABEL
          : null;

        return {
          subscriptionId: subscription.id,
          plan: isCaregiver ? "family" : "partner",
          monthlyPriceCents: subscription.monthlyPriceCents,
          state: subscription.state as SubscriptionState,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          periodEndAt,
          assignedSeniorLabel,
          quantity: subscription.quantity,
          periodEndUnavailable,
          freeSeat: isComplimentarySubscription(subscription.stripeSubscriptionId),
          billedByStripe,
        };
      }),
    );
  } catch (error) {
    logError("listMySubscriptions failed", error);
    return [];
  }
};

/**
 * Schedules cancellation of an owned Subscription at the end of the current
 * period (Req 9.3). A second submission, or a Subscription that is already
 * canceled, makes no Stripe call and returns the current status (Req 9.8, 9.9).
 */
export const cancelMySubscription = async (
  subscriptionId: string,
): Promise<CancelMySubscriptionResult> => {
  try {
    const user = await getSessionUser();
    if (!user) {
      return { ok: false, code: "not_signed_in", message: NOT_SIGNED_IN_MESSAGE };
    }

    const subscription = await findOwnedSubscription(user.id, subscriptionId);
    if (!subscription) {
      return { ok: false, code: "not_authorized", message: NOT_AUTHORIZED_MESSAGE };
    }

    if (subscription.state === SUBSCRIPTION_STATES.canceled) {
      return { ok: true, status: "already_canceled", periodEndAt: subscription.periodEndAt };
    }
    if (subscription.cancelAtPeriodEnd) {
      return { ok: true, status: "already_scheduled", periodEndAt: subscription.periodEndAt };
    }
    if (!isBilledByStripe(subscription.stripeSubscriptionId)) {
      return { ok: false, code: "not_billed", message: NOT_BILLED_MESSAGE };
    }

    let periodEnd: Date;
    try {
      ({ periodEnd } = await scheduleCancelAtPeriodEnd(subscription.stripeSubscriptionId));
    } catch (error) {
      if (error instanceof BillingError) {
        logError("cancelMySubscription billing failed", { operation: error.operation });
        return { ok: false, code: "billing_failed", message: BILLING_NOT_CHANGED_MESSAGE };
      }
      throw error;
    }

    await prisma.subscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: true, periodEndAt: periodEnd },
    });

    await recordAuditEvent(user.id, "subscription_cancel_scheduled");
    await sendCancellationEmail(user.email, periodEnd);

    revalidatePath(SETTINGS_PATH);
    return { ok: true, status: "scheduled", periodEndAt: periodEnd };
  } catch (error) {
    logError("cancelMySubscription failed", error);
    return { ok: false, code: "billing_failed", message: GENERIC_FAILURE_MESSAGE };
  }
};

/**
 * Clears a scheduled cancellation on an owned Subscription (Req 10.2). A
 * canceled Subscription is rejected (Req 10.5); one with nothing scheduled is a
 * no-op with no Stripe call.
 */
export const resumeMySubscription = async (
  subscriptionId: string,
): Promise<ResumeMySubscriptionResult> => {
  try {
    const user = await getSessionUser();
    if (!user) {
      return { ok: false, code: "not_signed_in", message: NOT_SIGNED_IN_MESSAGE };
    }

    const subscription = await findOwnedSubscription(user.id, subscriptionId);
    if (!subscription) {
      return { ok: false, code: "not_authorized", message: NOT_AUTHORIZED_MESSAGE };
    }

    if (subscription.state === SUBSCRIPTION_STATES.canceled) {
      return {
        ok: false,
        code: "already_canceled",
        message:
          "This subscription has already ended. Add protection from your dashboard to start a new one.",
      };
    }
    if (!subscription.cancelAtPeriodEnd || !isBilledByStripe(subscription.stripeSubscriptionId)) {
      return { ok: true, status: "not_scheduled" };
    }

    try {
      await resumeScheduledCancellation(subscription.stripeSubscriptionId);
    } catch (error) {
      if (error instanceof BillingError) {
        logError("resumeMySubscription billing failed", { operation: error.operation });
        return { ok: false, code: "billing_failed", message: BILLING_NOT_CHANGED_MESSAGE };
      }
      throw error;
    }

    await prisma.subscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: false },
    });

    await recordAuditEvent(user.id, "subscription_cancel_cleared");

    revalidatePath(SETTINGS_PATH);
    return { ok: true, status: "resumed" };
  } catch (error) {
    logError("resumeMySubscription failed", error);
    return { ok: false, code: "billing_failed", message: GENERIC_FAILURE_MESSAGE };
  }
};

/**
 * Creates a Stripe billing portal session for the signed-in User's own Stripe
 * customer and returns its URL; the portal returns to `/settings` (Req 11.2,
 * 11.3, 11.5). No local data is written.
 */
export const openBillingPortal = async (): Promise<OpenBillingPortalResult> => {
  try {
    const user = await getSessionUser();
    if (!user) return { ok: false, message: NOT_SIGNED_IN_MESSAGE };

    const account = await prisma.billingAccount.findFirst({
      where: { OR: [{ caregiver: { userId: user.id } }, { partner: { userId: user.id } }] },
      select: { stripeCustomerId: true },
    });
    const baseUrl = resolveBaseUrl();
    if (!account || !baseUrl) return { ok: false, message: PORTAL_UNAVAILABLE_MESSAGE };

    try {
      const session = await createBillingPortalSession(
        account.stripeCustomerId,
        `${baseUrl}${SETTINGS_PATH}`,
      );
      return { ok: true, url: session.url };
    } catch (error) {
      if (error instanceof BillingError) {
        logError("openBillingPortal billing failed", { operation: error.operation });
        return { ok: false, message: PORTAL_UNAVAILABLE_MESSAGE };
      }
      throw error;
    }
  } catch (error) {
    logError("openBillingPortal failed", error);
    return { ok: false, message: GENERIC_FAILURE_MESSAGE };
  }
};
