"use server";

/**
 * Legal acceptance Server Actions (Req 3, 4).
 *
 * The acting user is always derived from the Better Auth session; no
 * client-supplied user id is accepted. Acceptance records are append-only per
 * Legal_Version, and re-submitting the same version is a no-op.
 */

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import type { ActionResult } from "@/app/actions/auth";
import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";
import { recordAuditEvent } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { LEGAL_LAST_UPDATED } from "@/lib/legal";
import { ACCEPTANCE_DOCUMENT_SET, isCurrentLegalVersion } from "@/lib/legal-version";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";

export interface AcceptanceStatus {
  /** Most recent Acceptance_Record's version, or null when none exists. */
  readonly legalVersion: string | null;
  readonly acceptedAt: Date | null;
  /** True when the most recent record matches the live Legal_Version. */
  readonly isCurrent: boolean;
  /** True when a Caregiver accepted for this (Senior) user at creation. */
  readonly acceptedOnUsersBehalf: boolean;
}

const getSessionUserId = async (): Promise<string | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
};

/** The signed-in user's acceptance status, or null when signed out. */
export const getMyAcceptanceStatus = async (): Promise<AcceptanceStatus | null> => {
  const userId = await getSessionUserId();
  if (!userId) return null;

  const latest = await prisma.acceptanceRecord.findFirst({
    where: { userId },
    orderBy: { acceptedAt: "desc" },
    select: { legalVersion: true, acceptedAt: true, acceptedOnBehalfByUserId: true },
  });
  if (!latest) {
    return {
      legalVersion: null,
      acceptedAt: null,
      isCurrent: false,
      acceptedOnUsersBehalf: false,
    };
  }
  return {
    legalVersion: latest.legalVersion,
    acceptedAt: latest.acceptedAt,
    isCurrent: isCurrentLegalVersion(latest.legalVersion),
    acceptedOnUsersBehalf: latest.acceptedOnBehalfByUserId !== null,
  };
};

/** Records the signed-in user's acceptance of the current Legal_Version. */
export const acceptCurrentLegalVersion = async (): Promise<ActionResult> => {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return { ok: false, field: "form", message: "Please sign in to continue." };
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.acceptanceRecord.findUnique({
        where: { userId_legalVersion: { userId, legalVersion: LEGAL_LAST_UPDATED } },
        select: { id: true },
      });
      // Idempotent: the same version never creates a second row or audit event.
      if (existing) return;
      await tx.acceptanceRecord.upsert({
        where: { userId_legalVersion: { userId, legalVersion: LEGAL_LAST_UPDATED } },
        create: {
          userId,
          legalVersion: LEGAL_LAST_UPDATED,
          documentSet: ACCEPTANCE_DOCUMENT_SET,
          acceptedAt: new Date(),
        },
        update: {},
      });
      await recordAuditEvent(userId, "acceptance_recorded", tx);
    });

    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    logError("acceptCurrentLegalVersion failed", error);
    return { ok: false, field: "form", message: GENERIC_FAILURE_MESSAGE };
  }
};
