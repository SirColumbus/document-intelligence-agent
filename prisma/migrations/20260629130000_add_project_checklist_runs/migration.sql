-- Add project-scoped checklist runs and member-document snapshots.

CREATE TABLE "ProjectChecklistRun" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "status" "ChecklistRunStatus" NOT NULL DEFAULT 'RUNNING',
  "activeRunKey" TEXT,
  "plannerJson" JSONB NOT NULL,
  "failureReason" TEXT,
  "totalDocuments" INTEGER NOT NULL DEFAULT 0,
  "completedDocuments" INTEGER NOT NULL DEFAULT 0,
  "failedDocuments" INTEGER NOT NULL DEFAULT 0,
  "totalQuestions" INTEGER NOT NULL DEFAULT 0,
  "completedQuestions" INTEGER NOT NULL DEFAULT 0,
  "verifiedFindingCount" INTEGER NOT NULL DEFAULT 0,
  "missingEvidenceCount" INTEGER NOT NULL DEFAULT 0,
  "citationSupportRate" DOUBLE PRECISION,
  "averageConfidence" DOUBLE PRECISION,
  "lockedAt" TIMESTAMP(3),
  "lockExpiresAt" TIMESTAMP(3),
  "lockToken" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectChecklistRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectChecklistRunDocument" (
  "id" TEXT NOT NULL,
  "projectRunId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "projectDocumentId" TEXT,
  "documentRunId" TEXT,
  "userId" TEXT NOT NULL,
  "status" "ChecklistRunStatus" NOT NULL DEFAULT 'RUNNING',
  "failureReason" TEXT,
  "totalQuestions" INTEGER NOT NULL DEFAULT 0,
  "completedQuestions" INTEGER NOT NULL DEFAULT 0,
  "verifiedFindingCount" INTEGER NOT NULL DEFAULT 0,
  "missingEvidenceCount" INTEGER NOT NULL DEFAULT 0,
  "citationSupportRate" DOUBLE PRECISION,
  "averageConfidence" DOUBLE PRECISION,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectChecklistRunDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectChecklistRun_activeRunKey_key" ON "ProjectChecklistRun"("activeRunKey");
CREATE INDEX "ProjectChecklistRun_projectId_createdAt_idx" ON "ProjectChecklistRun"("projectId", "createdAt");
CREATE INDEX "ProjectChecklistRun_userId_createdAt_idx" ON "ProjectChecklistRun"("userId", "createdAt");
CREATE INDEX "ProjectChecklistRun_status_createdAt_idx" ON "ProjectChecklistRun"("status", "createdAt");
CREATE INDEX "ProjectChecklistRun_status_lockExpiresAt_idx" ON "ProjectChecklistRun"("status", "lockExpiresAt");

CREATE UNIQUE INDEX "ProjectChecklistRunDocument_projectRunId_documentId_key" ON "ProjectChecklistRunDocument"("projectRunId", "documentId");
CREATE INDEX "ProjectChecklistRunDocument_projectId_createdAt_idx" ON "ProjectChecklistRunDocument"("projectId", "createdAt");
CREATE INDEX "ProjectChecklistRunDocument_projectDocumentId_idx" ON "ProjectChecklistRunDocument"("projectDocumentId");
CREATE INDEX "ProjectChecklistRunDocument_documentId_idx" ON "ProjectChecklistRunDocument"("documentId");
CREATE INDEX "ProjectChecklistRunDocument_documentRunId_idx" ON "ProjectChecklistRunDocument"("documentRunId");
CREATE INDEX "ProjectChecklistRunDocument_userId_projectId_idx" ON "ProjectChecklistRunDocument"("userId", "projectId");
CREATE INDEX "ProjectChecklistRunDocument_status_updatedAt_idx" ON "ProjectChecklistRunDocument"("status", "updatedAt");

ALTER TABLE "ProjectChecklistRun" ADD CONSTRAINT "ProjectChecklistRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectChecklistRun" ADD CONSTRAINT "ProjectChecklistRun_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ChecklistTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ProjectChecklistRunDocument" ADD CONSTRAINT "ProjectChecklistRunDocument_projectRunId_fkey" FOREIGN KEY ("projectRunId") REFERENCES "ProjectChecklistRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectChecklistRunDocument" ADD CONSTRAINT "ProjectChecklistRunDocument_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectChecklistRunDocument" ADD CONSTRAINT "ProjectChecklistRunDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectChecklistRunDocument" ADD CONSTRAINT "ProjectChecklistRunDocument_projectDocumentId_fkey" FOREIGN KEY ("projectDocumentId") REFERENCES "ProjectDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProjectChecklistRunDocument" ADD CONSTRAINT "ProjectChecklistRunDocument_documentRunId_fkey" FOREIGN KEY ("documentRunId") REFERENCES "ChecklistRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION populate_project_checklist_run_document_membership()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_project_id text;
  resolved_user_id text;
  resolved_project_document_id text;
BEGIN
  SELECT
    pcr."projectId",
    pcr."userId",
    pd.id
  INTO resolved_project_id, resolved_user_id, resolved_project_document_id
  FROM "ProjectChecklistRun" pcr
  INNER JOIN "Project" p
    ON p.id = pcr."projectId"
    AND p."userId" = pcr."userId"
    AND p."archivedAt" IS NULL
  INNER JOIN "ProjectDocument" pd
    ON pd."projectId" = pcr."projectId"
    AND pd."documentId" = NEW."documentId"
    AND pd."userId" = pcr."userId"
  INNER JOIN "Document" d
    ON d.id = pd."documentId"
    AND d."userId" = pcr."userId"
    AND d."archivedAt" IS NULL
  WHERE pcr.id = NEW."projectRunId"
  FOR SHARE OF pcr, p, pd, d;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ProjectChecklistRunDocument must reference a current owned ProjectDocument membership'
      USING ERRCODE = '23514';
  END IF;

  NEW."projectId" := resolved_project_id;
  NEW."userId" := resolved_user_id;
  NEW."projectDocumentId" := resolved_project_document_id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_checklist_run_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."projectId" IS NOT DISTINCT FROM OLD."projectId"
    AND NEW."userId" IS NOT DISTINCT FROM OLD."userId" THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ProjectChecklistRunDocument" pcrd
    WHERE pcrd."projectRunId" = NEW.id
    FOR SHARE OF pcrd
  ) THEN
    RAISE EXCEPTION 'ProjectChecklistRun projectId or userId cannot change while member documents exist'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ProjectChecklistRunDocument_membership_populate"
BEFORE INSERT OR UPDATE OF "projectRunId", "projectId", "documentId", "userId" ON "ProjectChecklistRunDocument"
FOR EACH ROW
EXECUTE FUNCTION populate_project_checklist_run_document_membership();

CREATE CONSTRAINT TRIGGER "ProjectChecklistRun_scope_check"
AFTER UPDATE OF "projectId", "userId" ON "ProjectChecklistRun"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_checklist_run_scope_change();
