-- AlterTable
ALTER TABLE "known_contact" ADD COLUMN     "isFamily" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isPrimary" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "blocked_number" (
    "id" TEXT NOT NULL,
    "seniorId" TEXT NOT NULL,
    "e164Number" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blocked_number_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_session" (
    "id" TEXT NOT NULL,
    "seniorId" TEXT NOT NULL,
    "conferenceName" TEXT NOT NULL,
    "inboundCallId" TEXT NOT NULL,
    "seniorLegId" TEXT,
    "seniorLegAnswered" BOOLEAN NOT NULL DEFAULT false,
    "seniorJoined" BOOLEAN NOT NULL DEFAULT false,
    "familyLegIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "alertCallPlaced" BOOLEAN NOT NULL DEFAULT false,
    "outcome" TEXT,
    "endedAt" TIMESTAMP(3),
    "lastWarnAt" TIMESTAMP(3),
    "lastReplyAt" TIMESTAMP(3),
    "callRecordId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "call_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flagged_event" (
    "id" TEXT NOT NULL,
    "callSessionId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redFlagSentence" TEXT NOT NULL,
    "riskScore" INTEGER,

    CONSTRAINT "flagged_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_tool_call" (
    "id" TEXT NOT NULL,
    "callSessionId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "responseJson" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_tool_call_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "blocked_number_seniorId_e164Number_key" ON "blocked_number"("seniorId", "e164Number");

-- CreateIndex
CREATE UNIQUE INDEX "call_session_conferenceName_key" ON "call_session"("conferenceName");

-- CreateIndex
CREATE UNIQUE INDEX "call_session_inboundCallId_key" ON "call_session"("inboundCallId");

-- CreateIndex
CREATE UNIQUE INDEX "call_session_callRecordId_key" ON "call_session"("callRecordId");

-- CreateIndex
CREATE INDEX "call_session_seniorId_idx" ON "call_session"("seniorId");

-- CreateIndex
CREATE INDEX "flagged_event_callSessionId_occurredAt_idx" ON "flagged_event"("callSessionId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "processed_tool_call_callSessionId_dedupeKey_key" ON "processed_tool_call"("callSessionId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "blocked_number" ADD CONSTRAINT "blocked_number_seniorId_fkey" FOREIGN KEY ("seniorId") REFERENCES "senior_profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_session" ADD CONSTRAINT "call_session_seniorId_fkey" FOREIGN KEY ("seniorId") REFERENCES "senior_profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_session" ADD CONSTRAINT "call_session_callRecordId_fkey" FOREIGN KEY ("callRecordId") REFERENCES "call_record"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flagged_event" ADD CONSTRAINT "flagged_event_callSessionId_fkey" FOREIGN KEY ("callSessionId") REFERENCES "call_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

