-- AlterTable
ALTER TABLE "user" ADD COLUMN     "username" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "user_username_key" ON "user"("username");

-- Backfill: legacy accounts with no role row become Caregivers, replacing the
-- old read-time role creation on the /caregiver page.
INSERT INTO "caregiver_profile" ("id", "userId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, u."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "user" AS u
WHERE NOT EXISTS (SELECT 1 FROM "caregiver_profile" cp WHERE cp."userId" = u."id")
  AND NOT EXISTS (SELECT 1 FROM "senior_profile" sp WHERE sp."userId" = u."id")
  AND NOT EXISTS (SELECT 1 FROM "partner_profile" pp WHERE pp."userId" = u."id");
