"use server";

/**
 * Settings-side consent actions (Req 5, 13).
 *
 * A thin wrapper over `withdrawConsent` in `consent.ts`. The Senior is always
 * resolved from the Better Auth session on the server, so the Settings UI
 * never supplies a `seniorId` (Req 5.4). A Senior with no Consent_Record gets a
 * failure result and nothing changes (Req 5.6).
 */

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { withdrawConsent } from "@/app/actions/consent";
import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";
import { recordAuditEvent } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";

/** Result of {@link withdrawMyConsent}. */
export type WithdrawMyConsentResult =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly field: string; readonly message: string };

/** A linked Senior's consent status for a Caregiver's read-only view (Req 5.5). */
export interface LinkedSeniorConsent {
  readonly seniorId: string;
  readonly displayName: string;
  /** `none` when no Consent_Record exists. */
  readonly status: "given" | "withdrawn" | "none";
  readonly consentedAt: Date | null;
}

const SETTINGS_PATH = "/settings";
const WITHDRAWN_MESSAGE =
  "Consent withdrawn. Calls to the public number are no longer connected to you. Calls already processed are not affected.";

/**
 * Withdraws the signed-in Senior's consent, re-gates forwarding (done by
 * `withdrawConsent`) and records a `consent_withdrawn` Audit_Event.
 */
export const withdrawMyConsent = async (): Promise<WithdrawMyConsentResult> => {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) {
      return { ok: false, field: "form", message: "Please sign in to continue." };
    }
    const userId = session.user.id;

    const senior = await prisma.seniorProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!senior) {
      return {
        ok: false,
        field: "form",
        message: "Only a senior can withdraw consent.",
      };
    }

    const result = await withdrawConsent({ seniorId: senior.id });
    if (!result.ok) {
      return { ok: false, field: result.field, message: result.message };
    }

    await recordAuditEvent(userId, "consent_withdrawn");
    revalidatePath(SETTINGS_PATH);
    return { ok: true, message: WITHDRAWN_MESSAGE };
  } catch (error) {
    logError("withdrawMyConsent failed", error);
    return { ok: false, field: "form", message: GENERIC_FAILURE_MESSAGE };
  }
};

/**
 * Consent status of every Senior actively linked to the signed-in Caregiver.
 * Read-only: returns an empty list for non-Caregivers or signed-out callers.
 */
export const getLinkedSeniorsConsent = async (): Promise<
  readonly LinkedSeniorConsent[]
> => {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) return [];

    const links = await prisma.careLink.findMany({
      where: { active: true, caregiver: { userId: session.user.id } },
      orderBy: { createdAt: "asc" },
      select: {
        senior: {
          select: {
            id: true,
            user: { select: { name: true } },
            preferences: { select: { displayName: true } },
            consent: { select: { withdrawn: true, consentedAt: true } },
          },
        },
      },
    });

    return links.map(({ senior }) => ({
      seniorId: senior.id,
      displayName: senior.preferences?.displayName?.trim() || senior.user.name,
      status: senior.consent
        ? senior.consent.withdrawn
          ? "withdrawn"
          : "given"
        : "none",
      consentedAt: senior.consent?.consentedAt ?? null,
    }));
  } catch (error) {
    logError("getLinkedSeniorsConsent failed", error);
    return [];
  }
};
