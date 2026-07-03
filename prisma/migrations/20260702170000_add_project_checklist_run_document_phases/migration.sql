-- Expand project checklist member-document status into durable resume phases.
-- Existing RUNNING rows are mapped by whether a child checklist run already exists.

ALTER TABLE "ProjectChecklistRunDocument"
  ALTER COLUMN "status" DROP DEFAULT;

CREATE TYPE "ProjectChecklistRunDocumentStatus_new" AS ENUM (
  'QUEUED',
  'STARTING_CHECKLIST',
  'RUNNING_CHECKLIST',
  'CHECKLIST_COMPLETED',
  'MATRIX_PERSISTING',
  'COMPLETED',
  'FAILED'
);

ALTER TABLE "ProjectChecklistRunDocument"
  ALTER COLUMN "status" TYPE "ProjectChecklistRunDocumentStatus_new"
  USING (
    CASE
      WHEN "status"::text = 'RUNNING' AND "documentRunId" IS NULL THEN 'STARTING_CHECKLIST'
      WHEN "status"::text = 'RUNNING' THEN 'RUNNING_CHECKLIST'
      WHEN "status"::text = 'QUEUED' THEN 'QUEUED'
      WHEN "status"::text = 'COMPLETED' THEN 'COMPLETED'
      WHEN "status"::text = 'FAILED' THEN 'FAILED'
      ELSE 'FAILED'
    END
  )::"ProjectChecklistRunDocumentStatus_new";

DROP TYPE "ProjectChecklistRunDocumentStatus";

ALTER TYPE "ProjectChecklistRunDocumentStatus_new" RENAME TO "ProjectChecklistRunDocumentStatus";

ALTER TABLE "ProjectChecklistRunDocument"
  ALTER COLUMN "status" SET DEFAULT 'QUEUED';
