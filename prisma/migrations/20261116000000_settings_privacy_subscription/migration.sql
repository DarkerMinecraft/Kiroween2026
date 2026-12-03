-- AlterTable
ALTER TABLE "subscription" ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "periodEndAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "acceptance_record" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "legalVersion" TEXT NOT NULL,
    "documentSet" TEXT NOT NULL DEFAULT 'terms_and_privacy',
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "acceptedOnBehalfByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acceptance_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_event" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_retention_record" (
    "id" TEXT NOT NULL,
    "stripeCustomerId" TEXT NOT NULL,
    "stripeSubscriptionId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "amountCentsSnapshot" INTEGER,
    "subscriptionStartedAt" TIMESTAMP(3),
    "retainedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_retention_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "acceptance_record_userId_acceptedAt_idx" ON "acceptance_record"("userId", "acceptedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "acceptance_record_userId_legalVersion_key" ON "acceptance_record"("userId", "legalVersion");

-- CreateIndex
CREATE INDEX "audit_event_userId_action_occurredAt_idx" ON "audit_event"("userId", "action", "occurredAt");

-- AddForeignKey
ALTER TABLE "acceptance_record" ADD CONSTRAINT "acceptance_record_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acceptance_record" ADD CONSTRAINT "acceptance_record_acceptedOnBehalfByUserId_fkey" FOREIGN KEY ("acceptedOnBehalfByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
