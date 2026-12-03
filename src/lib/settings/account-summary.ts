/**
 * Loads the account facts shown in Settings for the signed-in user.
 * Everything is keyed by the session user id, never client input.
 */

import type { Role } from "@/lib/constants";
import { prisma } from "@/lib/prisma";

export interface AccountSummary {
  readonly name: string;
  readonly email: string;
  readonly username: string | null;
  readonly createdAt: Date;
  readonly emailVerified: boolean;
  readonly phoneVerified: boolean;
  /** E164 verification phone, or null. Mask before display. */
  readonly verificationPhone: string | null;
  /** Active Care_Links (Caregiver) or Partner_Memberships (Partner). */
  readonly linkCount: number | null;
  /** Senior only. */
  readonly senior: {
    readonly textSize: string;
    readonly contrastMode: string;
    readonly consent: { readonly withdrawn: boolean; readonly consentedAt: Date } | null;
    /** Names of the Caregivers or Partner that pay for protection. */
    readonly payerNames: readonly string[];
  } | null;
}

/** Returns null when the user row no longer exists. */
export const loadAccountSummary = async (
  userId: string,
  role: Role,
): Promise<AccountSummary | null> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      name: true,
      email: true,
      username: true,
      createdAt: true,
      emailVerified: true,
      phoneVerified: true,
      verificationPhoneNumber: true,
    },
  });
  if (!user) return null;

  const base = {
    name: user.name,
    email: user.email,
    username: user.username,
    createdAt: user.createdAt,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    verificationPhone: user.verificationPhoneNumber,
  };

  if (role === "caregiver") {
    const linkCount = await prisma.careLink.count({
      where: { active: true, caregiver: { userId } },
    });
    return { ...base, linkCount, senior: null };
  }

  if (role === "partner") {
    const linkCount = await prisma.partnerMembership.count({
      where: { active: true, partner: { userId } },
    });
    return { ...base, linkCount, senior: null };
  }

  const profile = await prisma.seniorProfile.findUnique({
    where: { userId },
    select: {
      preferences: { select: { textSize: true, contrastMode: true } },
      consent: { select: { withdrawn: true, consentedAt: true } },
      partnerMembership: {
        select: { active: true, partner: { select: { user: { select: { name: true } } } } },
      },
      careLinks: {
        where: { active: true },
        select: { caregiver: { select: { user: { select: { name: true } } } } },
      },
    },
  });

  const payerNames: string[] = [];
  if (profile?.partnerMembership?.active) {
    payerNames.push(profile.partnerMembership.partner.user.name);
  } else {
    for (const link of profile?.careLinks ?? []) payerNames.push(link.caregiver.user.name);
  }

  return {
    ...base,
    linkCount: null,
    senior: {
      textSize: profile?.preferences?.textSize ?? "large",
      contrastMode: profile?.preferences?.contrastMode ?? "standard",
      consent: profile?.consent ?? null,
      payerNames,
    },
  };
};
