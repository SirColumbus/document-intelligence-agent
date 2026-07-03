-- Add a queued lifecycle state for project checklist member documents.
-- Existing historical RUNNING/COMPLETED/FAILED rows are preserved.

CREATE TYPE "ProjectChecklistRunDocumentStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

ALTER TABLE "ProjectChecklistRunDocument"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "ProjectChecklistRunDocumentStatus"
    USING "status"::text::"ProjectChecklistRunDocumentStatus",
  ALTER COLUMN "status" SET DEFAULT 'QUEUED',
  ALTER COLUMN "startedAt" DROP DEFAULT,
  ALTER COLUMN "startedAt" DROP NOT NULL;
