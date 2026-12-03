/**
 * Family_Plan Checkout flow (`src/lib/checkout.ts`).
 *
 * Not a Server Action file on purpose: both functions take a Caregiver user id,
 * so callers must derive it from the session on the server and never accept it
 * from the browser.
 */
import { assertCareLink, AuthorizationError } from "@/lib/authz";
import { prisma } from "@/lib/prisma";
import { recordPaidCheckout } from "@/lib/billing-seats";
import {
  BillingError,
  createFamilyCheckoutSession,
  ensureBillingAccount,
  retrievePaidCheckoutSession,
} from "@/lib/stripe";

/** Result of {@link startFamilyCheckout}. */
export type StartCheckoutResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly code: "not_authorized" | "billing_failed"; readonly message: string };

/** Result of {@link confirmCheckoutSession}. */
export type ConfirmCheckoutResult =
  | { readonly ok: true; readonly outcome: "seat_created" | "senior_subscribed" | "already_recorded" }
  | { readonly ok: false; readonly reason: "unpaid" | "rejected" | "billing_failed" };

/** The public base URL Stripe redirects back to. */
const resolveBaseUrl = (): string | null => {
  const raw = process.env.BETTER_AUTH_URL || process.env.APP_BASE_URL;
  return raw ? raw.replace(/\/+$/, "") : null;
};

/**
 * Builds the dashboard URL Stripe returns to. `{CHECKOUT_SESSION_ID}` is a
 * Stripe placeholder and must stay un-encoded.
 */
const returnUrl = (baseUrl: string, seniorId: string | undefined, kind: "paid" | "canceled"): string => {
  const params = new URLSearchParams();
  if (seniorId) params.set("senior", seniorId);
  const query = params.toString();
  const prefix = `${baseUrl}/caregiver?${query ? `${query}&` : ""}`;
  return kind === "paid"
    ? `${prefix}checkout=paid&session_id={CHECKOUT_SESSION_ID}`
    : `${prefix}checkout=canceled`;
};

/**
 * Starts a Stripe Checkout session for one Family_Plan seat.
 *
 * With a `seniorId` the payment covers that existing Senior; without one it
 * buys a seat to use when adding a Senior.
 */
export const startFamilyCheckout = async (input: {
  caregiverUserId: string;
  seniorId?: string;
}): Promise<StartCheckoutResult> => {
  const { caregiverUserId, seniorId } = input;
  if (seniorId) {
    try {
      await assertCareLink(caregiverUserId, seniorId);
    } catch (error) {
      if (error instanceof AuthorizationError) {
        return { ok: false, code: "not_authorized", message: "You are not linked to this senior." };
      }
      throw error;
    }
  }
  const caregiver = await prisma.caregiverProfile.findUnique({
    where: { userId: caregiverUserId },
    select: { id: true, user: { select: { email: true, name: true } } },
  });
  if (!caregiver) {
    return { ok: false, code: "not_authorized", message: "Account is not a caregiver." };
  }
  const baseUrl = resolveBaseUrl();
  if (!baseUrl) {
    return { ok: false, code: "billing_failed", message: "Billing is not set up yet." };
  }
  try {
    const account = await ensureBillingAccount({
      caregiverId: caregiver.id,
      email: caregiver.user.email,
      name: caregiver.user.name,
    });
    const session = await createFamilyCheckoutSession({
      stripeCustomerId: account.stripeCustomerId,
      caregiverId: caregiver.id,
      seniorId,
      successUrl: returnUrl(baseUrl, seniorId, "paid"),
      cancelUrl: returnUrl(baseUrl, seniorId, "canceled"),
    });
    return { ok: true, url: session.url };
  } catch (error) {
    if (error instanceof BillingError) {
      console.error(
        `[checkout] ${error.operation} failed${error.code ? ` (${error.code})` : ""}: ${error.message}`,
      );
      return { ok: false, code: "billing_failed", message: "Could not start checkout. Please try again." };
    }
    throw error;
  }
};

/**
 * Verifies a returned Checkout session with Stripe and stores the seat.
 * Safe to call repeatedly for the same session.
 */
export const confirmCheckoutSession = async (input: {
  caregiverUserId: string;
  sessionId: string;
}): Promise<ConfirmCheckoutResult> => {
  const caregiver = await prisma.caregiverProfile.findUnique({
    where: { userId: input.caregiverUserId },
    select: { id: true },
  });
  if (!caregiver) return { ok: false, reason: "rejected" };
  try {
    const paid = await retrievePaidCheckoutSession(input.sessionId);
    if (!paid) return { ok: false, reason: "unpaid" };
    const recorded = await recordPaidCheckout(paid, caregiver.id);
    return recorded.ok ? { ok: true, outcome: recorded.outcome } : { ok: false, reason: "rejected" };
  } catch (error) {
    if (error instanceof BillingError) return { ok: false, reason: "billing_failed" };
    throw error;
  }
};
