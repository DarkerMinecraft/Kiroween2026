import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { syncCaregiverFamilyContact } from "@/lib/caregiver-family-contact";

/**
 * Backfill (`npm run backfill:caregiver-contacts`): makes every linked
 * Caregiver a Family_Contact of each Senior with an active Care_Link.
 *
 * Idempotent: the helper only adds or widens contacts, so re-running changes
 * nothing further. Each link runs in its own transaction. Logs counts only.
 */

export interface BackfillSummary {
  readonly links: number;
  readonly created: number;
  readonly updated: number;
  readonly skipped: number;
}

export const backfillCaregiverContacts = async (): Promise<BackfillSummary> => {
  const links = await prisma.careLink.findMany({
    where: { active: true },
    select: { caregiverId: true, seniorId: true },
    orderBy: { createdAt: "asc" },
  });

  const counts = { created: 0, updated: 0, skipped: 0 };
  for (const link of links) {
    const { action } = await prisma.$transaction((tx) => syncCaregiverFamilyContact(tx, link));
    counts[action] += 1;
  }
  return { links: links.length, ...counts };
};

// Run only when executed directly (not when imported by tests).
if (process.argv[1]?.endsWith("backfill-caregiver-contacts.ts")) {
  backfillCaregiverContacts()
    .then((summary) => {
      console.log(
        `Active links: ${summary.links}. created=${summary.created} updated=${summary.updated} skipped=${summary.skipped}`,
      );
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "Backfill failed.");
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
