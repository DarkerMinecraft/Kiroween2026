import { prisma } from "@/lib/prisma";

export interface EscalationCandidate {
  readonly careLinkCreatedAt: Date;
  /** E.164, or null when the caregiver has no number marked primary. */
  readonly primaryContactNumber: string | null;
}

/**
 * Resolves the Alert_Call target: the Primary_Family_Contact first; otherwise the primary
 * Caregiver_Contact_Number of the actively linked caregiver with the earliest Care_Link
 * among those that have one; otherwise null. Candidates must be actively linked only.
 */
export const resolveEscalationTarget = (
  primaryFamilyContact: string | null,
  candidates: readonly EscalationCandidate[],
): string | null => {
  if (primaryFamilyContact) return primaryFamilyContact;

  let best: EscalationCandidate | null = null;
  for (const candidate of candidates) {
    if (!candidate.primaryContactNumber) continue;
    if (!best || candidate.careLinkCreatedAt.getTime() < best.careLinkCreatedAt.getTime())
      best = candidate;
  }
  return best?.primaryContactNumber ?? null;
};

/** Reads the Senior's Primary_Family_Contact and linked caregivers' primary numbers, then resolves. */
export const loadEscalationTarget = async (seniorId: string): Promise<string | null> => {
  const primary = await prisma.knownContact.findFirst({
    where: { seniorId, isFamily: true, isPrimary: true },
    select: { e164Number: true },
  });
  if (primary) return primary.e164Number;

  const links = await prisma.careLink.findMany({
    where: { seniorId, active: true },
    orderBy: { createdAt: "asc" },
    select: {
      createdAt: true,
      caregiver: {
        select: {
          contactNumbers: {
            where: { isPrimary: true },
            take: 1,
            select: { e164Number: true },
          },
        },
      },
    },
  });

  return resolveEscalationTarget(
    null,
    links.map((link) => ({
      careLinkCreatedAt: link.createdAt,
      primaryContactNumber: link.caregiver.contactNumbers[0]?.e164Number ?? null,
    })),
  );
};
