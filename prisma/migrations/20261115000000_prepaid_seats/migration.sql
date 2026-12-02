-- AlterTable
ALTER TABLE "subscription" ADD COLUMN "billingAccountId" TEXT;

-- CreateIndex
CREATE INDEX "subscription_billingAccountId_idx" ON "subscription"("billingAccountId");

-- AddForeignKey
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_billingAccountId_fkey" FOREIGN KEY ("billingAccountId") REFERENCES "billing_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
