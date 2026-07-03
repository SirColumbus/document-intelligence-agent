-- CreateEnum
CREATE TYPE "WorkflowTraceEventType" AS ENUM (
  'EXTRACTION',
  'CHUNKING_INDEXING',
  'RETRIEVAL',
  'MODEL_EVALUATION',
  'CITATION_VERIFICATION',
  'REVIEWER_DECISION',
  'EXPORT_REVIEW_ACTION'
);

-- CreateEnum
CREATE TYPE "WorkflowTraceEventStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'SKIPPED'
);

-- CreateTable
CREATE TABLE "WorkflowTraceEvent" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "projectId" TEXT,
  "projectRunId" TEXT,
  "projectRunDocumentId" TEXT,
  "projectDocumentId" TEXT,
  "documentId" TEXT,
  "documentRunId" TEXT,
  "sourceFindingId" TEXT,
  "projectMatrixCellId" TEXT,
  "questionId" TEXT,
  "eventType" "WorkflowTraceEventType" NOT NULL,
  "status" "WorkflowTraceEventStatus" NOT NULL DEFAULT 'COMPLETED',
  "sequence" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "metadata" JSONB,
  "dedupeKey" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WorkflowTraceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowTraceEvent_dedupeKey_key" ON "WorkflowTraceEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "WorkflowTraceEvent_userId_occurredAt_id_idx" ON "WorkflowTraceEvent"("userId", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "WorkflowTraceEvent_projectId_projectRunId_occurredAt_id_idx" ON "WorkflowTraceEvent"("projectId", "projectRunId", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "WorkflowTraceEvent_projectMatrixCellId_sequence_occurredAt_id_idx" ON "WorkflowTraceEvent"("projectMatrixCellId", "sequence", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "WorkflowTraceEvent_documentId_occurredAt_id_idx" ON "WorkflowTraceEvent"("documentId", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "WorkflowTraceEvent_sourceFindingId_occurredAt_id_idx" ON "WorkflowTraceEvent"("sourceFindingId", "occurredAt", "id");
