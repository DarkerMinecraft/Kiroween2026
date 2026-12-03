import type { Prisma } from "@/generated/prisma/client";

/**
 * A linked Caregiver is automatically a Family_Contact of the Senior, so
 * "Operator, get <caregiver name>" finds them and their calls are not screened
 * like a stranger's.
 *
 * Call this inside the same transaction that creates a Care_Link or changes the
 * Caregiver's primary contact number.
 */

/** The Prisma client or a transaction client; both expose the same models. */
export type CaregiverFamilyContactClient = Prisma.TransactionClient;

export interface SyncCaregiverFamilyContactInput {
  readonly caregiverId: string;
  readonly seniorId: string;
}

export interface SyncCaregiverFamilyContactResult {
  readonly action: "created" | "updated" | "skipped";
}

/** KnownContact.displayName is VarChar(100). */
export const DISPLAY_NAME_MAX_LENGTH = 100;

/** Used when the Caregiver's account name is empty or whitespace only. */
export const FALLBACK_DISPLAY_NAME = "Family";

/**
 * The caregiver's first name: the first whitespace-separated word of the
 * account name, capped at 100 characters. Falls back to "Family" when the name
 * is empty so the contact always has a speakable name.
 */
export const deriveFirstName = (name: string | null | undefined): string => {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const capped = Array.from(first).slice(0, DISPLAY_NAME_MAX_LENGTH).join("");
  return capped === "" ? FALLBACK_DISPLAY_NAME : capped;
};

export const syncCaregiverFamilyContact = async (
  tx: CaregiverFamilyContactClient,
  { caregiverId, seniorId }: SyncCaregiverFamilyContactInput,
): Promise<SyncCaregiverFamilyContactResult> => {
  const primaryNumber = await tx.caregiverContactNumber.findFirst({
    where: { caregiverId, isPrimary: true },
    select: { e164Number: true },
  });
  if (!primaryNumber) return { action: "skipped" };

  const e164Number = primaryNumber.e164Number;
  const existing = await tx.knownContact.findUnique({
    where: { seniorId_e164Number: { seniorId, e164Number } },
    select: { id: true },
  });

  if (existing) {
    // Only widen: never overwrite the Senior's chosen name or primary flag.
    await tx.knownContact.update({
      where: { id: existing.id },
      data: { isFamily: true },
    });
    return { action: "updated" };
  }

  const caregiver = await tx.caregiverProfile.findUnique({
    where: { id: caregiverId },
    select: { user: { select: { name: true } } },
  });
  const hasPrimaryFamily = await tx.knownContact.findFirst({
    where: { seniorId, isFamily: true, isPrimary: true },
    select: { id: true },
  });

  // upsert (not create) so a concurrent identical sync cannot trip the unique key.
  await tx.knownContact.upsert({
    where: { seniorId_e164Number: { seniorId, e164Number } },
    update: { isFamily: true },
    create: {
      seniorId,
      e164Number,
      displayName: deriveFirstName(caregiver?.user.name),
      isFamily: true,
      isPrimary: !hasPrimaryFamily,
    },
  });
  return { action: "created" };
};
