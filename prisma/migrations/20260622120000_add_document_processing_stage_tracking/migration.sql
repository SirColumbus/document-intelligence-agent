CREATE TYPE "DocumentProcessingStageType" AS ENUM (
  'QUEUED',
  'TEXT_EXTRACTION',
  'CHUNKING',
  'EMBEDDING_INDEXING',
  'METADATA_EXTRACTION',
  'READY_FOR_CHECKLIST'
);

CREATE TYPE "DocumentProcessingStageStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'SKIPPED'
);

CREATE TABLE "DocumentProcessingStage" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "processingRunId" TEXT NOT NULL,
  "stage" "DocumentProcessingStageType" NOT NULL,
  "status" "DocumentProcessingStageStatus" NOT NULL DEFAULT 'PENDING',
  "metrics" JSONB,
  "failureReason" TEXT,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "heartbeatAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "DocumentProcessingStage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DocumentProcessingStage_documentId_processingRunId_stage_key"
ON "DocumentProcessingStage"("documentId", "processingRunId", "stage");

CREATE INDEX "DocumentProcessingStage_documentId_processingRunId_updatedAt_idx"
ON "DocumentProcessingStage"("documentId", "processingRunId", "updatedAt");

CREATE INDEX "DocumentProcessingStage_stage_status_heartbeatAt_idx"
ON "DocumentProcessingStage"("stage", "status", "heartbeatAt");

ALTER TABLE "DocumentProcessingStage"
ADD CONSTRAINT "DocumentProcessingStage_documentId_fkey"
FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
