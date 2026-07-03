-- Add persisted project-scoped matrix cells copied from grounded document checklist findings.

CREATE TABLE "ProjectMatrixCell" (
  "id" TEXT NOT NULL,
  "projectRunId" TEXT NOT NULL,
  "projectRunDocumentId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "projectDocumentId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "sourceFindingId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "status" "ChecklistFindingStatus" NOT NULL,
  "executionStatus" "ChecklistFindingExecutionStatus" NOT NULL DEFAULT 'COMPLETED',
  "riskLevel" "ChecklistRiskLevel" NOT NULL DEFAULT 'UNKNOWN',
  "answer" TEXT NOT NULL,
  "rationale" TEXT,
  "confidence" DOUBLE PRECISION,
  "modelJson" JSONB NOT NULL,
  "citationQuoteVerified" BOOLEAN NOT NULL DEFAULT false,
  "evidenceMissing" BOOLEAN NOT NULL DEFAULT false,
  "qualityIssues" JSONB NOT NULL,
  "reviewerStatus" "ChecklistReviewerStatus" NOT NULL DEFAULT 'PENDING',
  "reviewerNote" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectMatrixCell_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectMatrixCell_projectRunId_documentId_questionId_key" ON "ProjectMatrixCell"("projectRunId", "documentId", "questionId");
CREATE INDEX "ProjectMatrixCell_projectId_projectRunId_idx" ON "ProjectMatrixCell"("projectId", "projectRunId");
CREATE INDEX "ProjectMatrixCell_projectRunDocumentId_questionId_idx" ON "ProjectMatrixCell"("projectRunDocumentId", "questionId");
CREATE INDEX "ProjectMatrixCell_projectDocumentId_idx" ON "ProjectMatrixCell"("projectDocumentId");
CREATE INDEX "ProjectMatrixCell_documentId_status_idx" ON "ProjectMatrixCell"("documentId", "status");
CREATE INDEX "ProjectMatrixCell_sourceFindingId_idx" ON "ProjectMatrixCell"("sourceFindingId");
CREATE INDEX "ProjectMatrixCell_reviewerStatus_updatedAt_idx" ON "ProjectMatrixCell"("reviewerStatus", "updatedAt");

ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_projectRunId_fkey" FOREIGN KEY ("projectRunId") REFERENCES "ProjectChecklistRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_projectRunDocumentId_fkey" FOREIGN KEY ("projectRunDocumentId") REFERENCES "ProjectChecklistRunDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_projectDocumentId_fkey" FOREIGN KEY ("projectDocumentId") REFERENCES "ProjectDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_sourceFindingId_fkey" FOREIGN KEY ("sourceFindingId") REFERENCES "ChecklistFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCell" ADD CONSTRAINT "ProjectMatrixCell_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "ChecklistQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION populate_project_matrix_cell_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_project_run_id text;
  resolved_project_id text;
  resolved_project_document_id text;
  resolved_document_id text;
  resolved_question_id text;
BEGIN
  SELECT
    pcrd."projectRunId",
    pcrd."projectId",
    pcrd."projectDocumentId",
    pcrd."documentId",
    cf."questionId"
  INTO
    resolved_project_run_id,
    resolved_project_id,
    resolved_project_document_id,
    resolved_document_id,
    resolved_question_id
  FROM "ProjectChecklistRunDocument" pcrd
  INNER JOIN "ProjectChecklistRun" pcr
    ON pcr.id = pcrd."projectRunId"
    AND pcr."projectId" = pcrd."projectId"
    AND pcr."userId" = pcrd."userId"
  INNER JOIN "Project" p
    ON p.id = pcrd."projectId"
    AND p."userId" = pcrd."userId"
    AND p."archivedAt" IS NULL
  INNER JOIN "ProjectDocument" pd
    ON pd.id = pcrd."projectDocumentId"
    AND pd."projectId" = pcrd."projectId"
    AND pd."documentId" = pcrd."documentId"
    AND pd."userId" = pcrd."userId"
  INNER JOIN "Document" d
    ON d.id = pcrd."documentId"
    AND d."userId" = pcrd."userId"
    AND d."archivedAt" IS NULL
  INNER JOIN "ChecklistFinding" cf
    ON cf.id = NEW."sourceFindingId"
    AND cf."documentId" = pcrd."documentId"
  INNER JOIN "ChecklistRun" cr
    ON cr.id = cf."runId"
    AND cr.id = pcrd."documentRunId"
    AND cr."documentId" = pcrd."documentId"
    AND cr."userId" = pcrd."userId"
  INNER JOIN "ChecklistQuestion" cq
    ON cq.id = cf."questionId"
    AND cq."templateId" = pcr."templateId"
  WHERE pcrd.id = NEW."projectRunDocumentId"
    AND pcrd."projectRunId" = NEW."projectRunId"
  FOR SHARE OF pcrd, pcr, p, pd, d, cf, cr, cq;

  IF NOT FOUND OR resolved_project_document_id IS NULL THEN
    RAISE EXCEPTION 'ProjectMatrixCell must reference a current owned project run document and source finding'
      USING ERRCODE = '23514';
  END IF;

  NEW."projectRunId" := resolved_project_run_id;
  NEW."projectId" := resolved_project_id;
  NEW."projectDocumentId" := resolved_project_document_id;
  NEW."documentId" := resolved_document_id;
  NEW."questionId" := resolved_question_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ProjectMatrixCell_scope_populate"
BEFORE INSERT OR UPDATE OF "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "sourceFindingId", "questionId" ON "ProjectMatrixCell"
FOR EACH ROW
EXECUTE FUNCTION populate_project_matrix_cell_scope();
