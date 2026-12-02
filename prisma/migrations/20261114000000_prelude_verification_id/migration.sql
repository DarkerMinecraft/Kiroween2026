-- RenameColumn (preserves existing rows)
ALTER TABLE "phone_verification" RENAME COLUMN "surgeVerificationId" TO "preludeVerificationId";

-- RenameIndex
ALTER INDEX "phone_verification_surgeVerificationId_key" RENAME TO "phone_verification_preludeVerificationId_key";
