-- CreateEnum
CREATE TYPE "DocumentProcessingQueueOutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "DocumentProcessingQueueOutbox" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "processingRunId" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "status" "DocumentProcessingQueueOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentProcessingQueueOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocProcQueueOutbox_document_run_event_key" ON "DocumentProcessingQueueOutbox"("documentId", "processingRunId", "eventName");

-- CreateIndex
CREATE INDEX "DocProcQueueOutbox_status_next_created_idx" ON "DocumentProcessingQueueOutbox"("status", "nextAttemptAt", "createdAt");

-- CreateIndex
CREATE INDEX "DocProcQueueOutbox_status_locked_idx" ON "DocumentProcessingQueueOutbox"("status", "lockedAt");

-- CreateIndex
CREATE INDEX "DocProcQueueOutbox_user_created_idx" ON "DocumentProcessingQueueOutbox"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DocProcQueueOutbox_document_run_idx" ON "DocumentProcessingQueueOutbox"("documentId", "processingRunId");

-- AddForeignKey
ALTER TABLE "DocumentProcessingQueueOutbox" ADD CONSTRAINT "DocumentProcessingQueueOutbox_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
