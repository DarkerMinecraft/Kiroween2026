"use server";

/**
 * Account deletion Server Actions (Req 7, 13).
 *
 * Order of operations for `deleteMyAccount`:
 * 1. Confirmation phrase and password (Recent_Auth_Check). Nothing else runs on failure.
 * 2. External side effects (Stripe cancellation, Protection_Number release).
 *    Any failure stops here with no local change (Req 7.13).
 * 3. One database transaction (Req 7.17): deactivate links, re-gate affected
 *    Seniors, delete chosen Seniors, write billing retention rows and the
 *    `account_deleted` Audit_Event, delete the User row.
 * 4. Clear the role hint cookie and the session.
 *
 * The acting user and role always come from the session, never the client.
 */

import { cookies, headers } from "next/headers";

import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";
import { recordAuditEvent } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { resolveRole } from "@/lib/authz";
import { isBilledByStripe } from "@/lib/complimentary";
import { ROLES, SUBSCRIPTION_STATES, type Role } from "@/lib/constants";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { regateSeniorForwarding } from "@/lib/screening";
import { clearRoleHint } from "@/lib/session-role";
import { releaseNumber, TelephonyError } from "@/lib/signalwire";
import { BillingError, cancelSubscription } from "@/lib/stripe";

/** The phrase the User must type to confirm deletion (Req 7.2). */
const DELETE_CONFIRMATION_PHRASE = "DELETE";

const PRIVACY_RETRY_HINT =
  "Nothing was deleted. Please try again, or contact the privacy mailbox for help.";

/** A Senior named in a deletion warning. */
export interface DeletionPreviewSenior {
  readonly seniorId: string;
  readonly displayName: string;
}

/** What deleting the signed-in account would affect (Req 7.8, 7.16). */
export interface DeletionPreview {
  /** Seniors left with no active Caregiver after this Caregiver is deleted. */
  readonly willOrphanSeniors: ReadonlyArray<DeletionPreviewSenior>;
  /** Orphaned Seniors this Caregiver created, which they may also delete. */
  readonly soleCaregiverOfOwnSeniors: ReadonlyArray<DeletionPreviewSenior>;
}

export interface DeleteAccountInput {
  /** Must equal `DELETE` exactly (Req 7.2). */
  readonly confirmationPhrase: string;
  /** Current password for the Recent_Auth_Check (Req 7.2). */
  readonly currentPassword: string;
  /** Sole-owned Seniors to delete as well (Req 7.16). */
  readonly alsoDeleteSeniorIds?: readonly string[];
}

export type DeleteAccountResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "bad_confirmation" | "bad_auth" | "billing_failed" | "release_failed" | "failed";
      readonly message: string;
    };

const emptyPreview: DeletionPreview = {
  willOrphanSeniors: [],
  soleCaregiverOfOwnSeniors: [],
};

/**
 * Seniors actively linked to `caregiverUserId` that have no other active
 * Caregiver, split into all orphaned and those this Caregiver created.
 * A Senior is "created by" the Caregiver when the Caregiver accepted the legal
 * documents on the Senior's behalf (see `createSeniorProfile`).
 */
const findOrphanedSeniors = async (
  caregiverUserId: string,
): Promise<{
  orphaned: DeletionPreviewSenior[];
  soleOwned: DeletionPreviewSenior[];
}> => {
  const links = await prisma.careLink.findMany({
    where: { active: true, caregiver: { userId: caregiverUserId } },
    orderBy: { createdAt: "asc" },
    select: {
      senior: {
        select: {
          id: true,
          user: {
            select: {
              name: true,
              acceptanceRecords: {
                where: { acceptedOnBehalfByUserId: caregiverUserId },
                select: { id: true },
                take: 1,
              },
            },
          },
          preferences: { select: { displayName: true } },
          careLinks: {
            where: { active: true, caregiver: { userId: { not: caregiverUserId } } },
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  });

  const orphaned: DeletionPreviewSenior[] = [];
  const soleOwned: DeletionPreviewSenior[] = [];
  for (const { senior } of links) {
    if (senior.careLinks.length > 0) continue;
    const entry = {
      seniorId: senior.id,
      displayName: senior.preferences?.displayName?.trim() || senior.user.name,
    };
    orphaned.push(entry);
    if (senior.user.acceptanceRecords.length > 0) soleOwned.push(entry);
  }
  return { orphaned, soleOwned };
};

/**
 * Read-only preview for the confirmation dialog. Empty for non-Caregivers and
 * signed-out callers.
 */
export const getDeletionPreview = async (): Promise<DeletionPreview> => {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) return emptyPreview;
    const role = await resolveRole(session.user.id);
    if (role !== ROLES.caregiver) return emptyPreview;

    const { orphaned, soleOwned } = await findOrphanedSeniors(session.user.id);
    return { willOrphanSeniors: orphaned, soleCaregiverOfOwnSeniors: soleOwned };
  } catch (error) {
    logError("getDeletionPreview failed", error);
    return emptyPreview;
  }
};

/** Recent_Auth_Check: verifies the password against the credential account. */
const verifyPassword = async (userId: string, password: string): Promise<boolean> => {
  if (password === "") return false;
  const account = await prisma.account.findFirst({
    where: { userId, providerId: "credential" },
    select: { password: true },
  });
  if (!account?.password) return false;
  const ctx = await auth.$context;
  return ctx.password.verify({ hash: account.password, password });
};

interface RetainedSubscription {
  readonly stripeSubscriptionId: string;
  readonly stripeCustomerId: string;
  readonly plan: "family" | "partner";
  readonly amountCentsSnapshot: number | null;
  readonly subscriptionStartedAt: Date;
  readonly needsStripeCancel: boolean;
  /** False for free seats and demo trials: nothing exists in Stripe, nothing was billed. */
  readonly billedByStripe: boolean;
}

/** Collects the subscriptions owned by the account (Caregiver or Partner). */
const collectOwnedSubscriptions = async (
  userId: string,
  role: Role,
): Promise<RetainedSubscription[]> => {
  if (role === ROLES.senior) return [];
  const plan = role === ROLES.caregiver ? "family" : "partner";

  const billing = await prisma.billingAccount.findFirst({
    where:
      role === ROLES.caregiver
        ? { caregiver: { userId } }
        : { partner: { userId } },
    select: {
      stripeCustomerId: true,
      subscriptions: {
        select: {
          stripeSubscriptionId: true,
          state: true,
          monthlyPriceCents: true,
          createdAt: true,
        },
      },
    },
  });
  if (!billing) return [];

  return billing.subscriptions.map((sub) => {
    const billedByStripe = isBilledByStripe(sub.stripeSubscriptionId);
    return {
      stripeSubscriptionId: sub.stripeSubscriptionId,
      stripeCustomerId: billing.stripeCustomerId,
      plan,
      amountCentsSnapshot: sub.monthlyPriceCents,
      subscriptionStartedAt: sub.createdAt,
      // Free seats and demo trials have no Stripe subscription to cancel.
      needsStripeCancel: billedByStripe && sub.state !== SUBSCRIPTION_STATES.canceled,
      billedByStripe,
    };
  });
};

/** Releases a Senior's Protection_Number at SignalWire; throws TelephonyError on failure. */
const releaseSeniorNumbers = async (seniorIds: readonly string[]): Promise<void> => {
  if (seniorIds.length === 0) return;
  const numbers = await prisma.protectionNumber.findMany({
    where: { seniorId: { in: [...seniorIds] } },
    select: { signalwireId: true },
  });
  for (const number of numbers) {
    if (number.signalwireId) await releaseNumber(number.signalwireId);
  }
};

/**
 * Permanently deletes the signed-in User's account (Req 7).
 *
 * Returns `{ ok: true }` on success; the client then redirects to the landing
 * page with a confirmation flag (Req 7.12).
 */
export const deleteMyAccount = async (
  input: DeleteAccountInput,
): Promise<DeleteAccountResult> => {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) {
      return { ok: false, code: "bad_auth", message: "Please sign in to continue." };
    }
    const userId = session.user.id;

    // 1. Confirmation phrase and Recent_Auth_Check (Req 7.2, 7.3).
    if (input.confirmationPhrase !== DELETE_CONFIRMATION_PHRASE) {
      return {
        ok: false,
        code: "bad_confirmation",
        message: `Type ${DELETE_CONFIRMATION_PHRASE} exactly to confirm.`,
      };
    }
    if (!(await verifyPassword(userId, input.currentPassword))) {
      return { ok: false, code: "bad_auth", message: "That password is not correct." };
    }

    const role = await resolveRole(userId);
    if (!role) {
      return { ok: false, code: "failed", message: GENERIC_FAILURE_MESSAGE };
    }

    // Only sole-owned Seniors of a Caregiver may be deleted along (Req 7.16).
    let seniorsToDelete: string[] = [];
    if (role === ROLES.caregiver && (input.alsoDeleteSeniorIds?.length ?? 0) > 0) {
      const { soleOwned } = await findOrphanedSeniors(userId);
      const allowed = new Set(soleOwned.map((senior) => senior.seniorId));
      const requested = new Set(input.alsoDeleteSeniorIds);
      seniorsToDelete = [...requested].filter((id) => allowed.has(id));
    }

    // 2. External side effects first; stop with no local change on failure (Req 7.13).
    const subscriptions = await collectOwnedSubscriptions(userId, role);
    try {
      for (const sub of subscriptions) {
        if (sub.needsStripeCancel) await cancelSubscription(sub.stripeSubscriptionId);
      }
    } catch (error) {
      if (error instanceof BillingError) {
        logError("deleteMyAccount billing cancellation failed", error);
        return {
          ok: false,
          code: "billing_failed",
          message: `We could not cancel your subscription. ${PRIVACY_RETRY_HINT}`,
        };
      }
      throw error;
    }

    try {
      if (role === ROLES.senior) {
        const own = await prisma.seniorProfile.findUnique({
          where: { userId },
          select: { id: true },
        });
        if (own) await releaseSeniorNumbers([own.id]);
      }
      await releaseSeniorNumbers(seniorsToDelete);
    } catch (error) {
      if (error instanceof TelephonyError) {
        logError("deleteMyAccount number release failed", error);
        return {
          ok: false,
          code: "release_failed",
          message: `We could not release the protection number. ${PRIVACY_RETRY_HINT}`,
        };
      }
      throw error;
    }

    // 3. Local deletion in a single transaction (Req 7.17).
    await prisma.$transaction(async (tx) => {
      const seniorsToRegate: string[] = [];

      if (role === ROLES.caregiver) {
        const profile = await tx.caregiverProfile.findUnique({
          where: { userId },
          select: { id: true },
        });
        if (profile) {
          const linked = await tx.careLink.findMany({
            where: { caregiverId: profile.id },
            select: { seniorId: true },
          });
          await tx.careLink.updateMany({
            where: { caregiverId: profile.id },
            data: { active: false },
          });
          seniorsToRegate.push(
            ...linked.map((link) => link.seniorId).filter((id) => !seniorsToDelete.includes(id)),
          );
        }
        if (seniorsToDelete.length > 0) {
          const seniorUsers = await tx.seniorProfile.findMany({
            where: { id: { in: seniorsToDelete } },
            select: { userId: true },
          });
          await tx.user.deleteMany({
            where: { id: { in: seniorUsers.map((senior) => senior.userId) } },
          });
        }
      } else if (role === ROLES.partner) {
        const profile = await tx.partnerProfile.findUnique({
          where: { userId },
          select: { id: true },
        });
        if (profile) {
          const members = await tx.partnerMembership.findMany({
            where: { partnerId: profile.id },
            select: { seniorId: true },
          });
          await tx.partnerMembership.updateMany({
            where: { partnerId: profile.id },
            data: { active: false },
          });
          seniorsToRegate.push(...members.map((member) => member.seniorId));
        }
      } else {
        // A Caregiver-paid seat stays with the Caregiver as an unassigned seat
        // instead of being removed with the Senior.
        const senior = await tx.seniorProfile.findUnique({
          where: { userId },
          select: { id: true },
        });
        if (senior) {
          await tx.subscription.updateMany({
            where: { seniorId: senior.id, billingAccountId: { not: null } },
            data: { seniorId: null },
          });
        }
      }

      // Retention rows hold Stripe ids, plan, amount and dates only (Req 7.14).
      // Only billed subscriptions are kept; free seats and demo trials were never charged.
      const retained = subscriptions.filter((sub) => sub.billedByStripe);
      if (retained.length > 0) {
        await tx.billingRetentionRecord.createMany({
          data: retained.map((sub) => ({
            stripeCustomerId: sub.stripeCustomerId,
            stripeSubscriptionId: sub.stripeSubscriptionId,
            plan: sub.plan,
            amountCentsSnapshot: sub.amountCentsSnapshot,
            subscriptionStartedAt: sub.subscriptionStartedAt,
          })),
        });
      }

      // Stores only the deleted user id (Req 7.15).
      await recordAuditEvent(userId, "account_deleted", tx);

      await tx.user.delete({ where: { id: userId } });

      // Subscriptions owned by the deleted account are gone now; re-gate the
      // Seniors that remain (Req 7.7, 7.10).
      for (const seniorId of seniorsToRegate) {
        await regateSeniorForwarding(seniorId, tx);
      }
    });

    // 4. Clear the role hint cookie and the session (Req 7.11).
    clearRoleHint(await cookies());
    try {
      await auth.api.signOut({ headers: await headers() });
    } catch (error) {
      // The session rows were already removed by the cascade.
      logError("deleteMyAccount sign-out after deletion failed", error);
    }

    return { ok: true };
  } catch (error) {
    logError("deleteMyAccount failed", error);
    return { ok: false, code: "failed", message: GENERIC_FAILURE_MESSAGE };
  }
};
