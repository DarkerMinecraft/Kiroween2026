-- AlterTable: new columns are nullable or defaulted, so existing rows stay valid.
ALTER TABLE "user" ADD COLUMN     "verificationPhoneNumber" TEXT,
ADD COLUMN     "phoneVerified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "phone_verification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "surgeVerificationId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "phone_verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_send_log" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_send_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_verificationPhoneNumber_idx" ON "user"("verificationPhoneNumber");

-- CreateIndex
CREATE UNIQUE INDEX "phone_verification_surgeVerificationId_key" ON "phone_verification"("surgeVerificationId");

-- CreateIndex
CREATE INDEX "phone_verification_userId_status_idx" ON "phone_verification"("userId", "status");

-- CreateIndex
CREATE INDEX "verification_send_log_userId_channel_sentAt_idx" ON "verification_send_log"("userId", "channel", "sentAt");

-- AddForeignKey
ALTER TABLE "phone_verification" ADD CONSTRAINT "phone_verification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_send_log" ADD CONSTRAINT "verification_send_log_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
