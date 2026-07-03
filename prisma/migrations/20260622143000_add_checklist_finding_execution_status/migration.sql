-- Add item-level execution status for checklist findings.

CREATE TYPE "ChecklistFindingExecutionStatus" AS ENUM ('COMPLETED', 'FAILED');

ALTER TABLE "ChecklistFinding"
  ADD COLUMN "executionStatus" "ChecklistFindingExecutionStatus" NOT NULL DEFAULT 'COMPLETED';

CREATE INDEX "ChecklistFinding_documentId_executionStatus_idx" ON "ChecklistFinding"("documentId", "executionStatus");
