CREATE TABLE "DocumentProcessingStageAttempt" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "processingRunId" TEXT NOT NULL,
  "stage" "DocumentProcessingStageType" NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "status" "DocumentProcessingStageStatus" NOT NULL,
  "metrics" JSONB,
  "failureReason" TEXT,
  "failureCode" TEXT,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "skippedAt" TIMESTAMP(3),
  "durationMs" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DocumentProcessingStageAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocProcStageAttempt_docRun_stage_attempt_idx"
ON "DocumentProcessingStageAttempt"("documentId", "processingRunId", "stage", "attemptNumber");

CREATE INDEX "DocProcStageAttempt_docRun_stage_created_idx"
ON "DocumentProcessingStageAttempt"("documentId", "processingRunId", "stage", "createdAt");

CREATE INDEX "DocProcStageAttempt_stage_status_created_idx"
ON "DocumentProcessingStageAttempt"("stage", "status", "createdAt");

ALTER TABLE "DocumentProcessingStageAttempt"
ADD CONSTRAINT "DocumentProcessingStageAttempt_documentId_fkey"
FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
