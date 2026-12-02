-- AlterTable
ALTER TABLE "senior_profile" ADD COLUMN     "personalNumber" TEXT,
ADD COLUMN     "lastTestCallAt" TIMESTAMP(3),
ADD COLUMN     "lastTestAlertAt" TIMESTAMP(3);

-- Backfill personalNumber from existing protection numbers
UPDATE "senior_profile" AS sp
SET "personalNumber" = pn."personalNumber"
FROM "protection_number" AS pn
WHERE pn."seniorId" = sp."id" AND sp."personalNumber" IS NULL;

-- CreateTable
CREATE TABLE "caregiver_contact_number" (
    "id" TEXT NOT NULL,
    "caregiverId" TEXT NOT NULL,
    "e164Number" TEXT NOT NULL,
    "label" VARCHAR(50),
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "caregiver_contact_number_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "senior_preferences" (
    "id" TEXT NOT NULL,
    "seniorId" TEXT NOT NULL,
    "textSize" TEXT NOT NULL DEFAULT 'large',
    "contrastMode" TEXT NOT NULL DEFAULT 'standard',
    "displayName" VARCHAR(50),
    "showKnownContacts" BOOLEAN NOT NULL DEFAULT true,
    "showRecentCalls" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "senior_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "caregiver_contact_number_caregiverId_isPrimary_idx" ON "caregiver_contact_number"("caregiverId", "isPrimary");

-- CreateIndex
CREATE UNIQUE INDEX "caregiver_contact_number_caregiverId_e164Number_key" ON "caregiver_contact_number"("caregiverId", "e164Number");

-- CreateIndex
CREATE UNIQUE INDEX "senior_preferences_seniorId_key" ON "senior_preferences"("seniorId");

-- AddForeignKey
ALTER TABLE "caregiver_contact_number" ADD CONSTRAINT "caregiver_contact_number_caregiverId_fkey" FOREIGN KEY ("caregiverId") REFERENCES "caregiver_profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "senior_preferences" ADD CONSTRAINT "senior_preferences_seniorId_fkey" FOREIGN KEY ("seniorId") REFERENCES "senior_profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
