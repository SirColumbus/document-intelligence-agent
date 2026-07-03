CREATE TYPE "WorkflowPhaseTimingType" AS ENUM (
  'DOCUMENT_PROCESSING',
  'CHECKLIST_RUN',
  'PROJECT_CHECKLIST_RUN',
  'PROJECT_CHECKLIST_RUN_DOCUMENT',
  'CHECKLIST_QUESTION',
  'PROJECT_MATRIX_CELL'
);

CREATE TYPE "WorkflowPhaseTimingStatus" AS ENUM (
  'RUNNING',
  'COMPLETED',
  'FAILED'
);

CREATE TABLE "WorkflowPhaseTiming" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "documentId" TEXT,
  "processingRunId" TEXT,
  "checklistRunId" TEXT,
  "projectId" TEXT,
  "projectRunId" TEXT,
  "projectRunDocumentId" TEXT,
  "projectDocumentId" TEXT,
  "questionId" TEXT,
  "projectMatrixCellId" TEXT,
  "phaseType" "WorkflowPhaseTimingType" NOT NULL,
  "phaseName" TEXT NOT NULL,
  "status" "WorkflowPhaseTimingStatus" NOT NULL DEFAULT 'RUNNING',
  "startedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "durationMs" INTEGER,
  "inputCount" INTEGER,
  "outputCount" INTEGER,
  "retrievedChunkCount" INTEGER,
  "citationCount" INTEGER,
  "findingCount" INTEGER,
  "documentCount" INTEGER,
  "questionCount" INTEGER,
  "provider" TEXT,
  "model" TEXT,
  "errorClass" TEXT,
  "errorCode" TEXT,
  "dedupeKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "WorkflowPhaseTiming_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkflowPhaseTiming_user_dedupe_key"
ON "WorkflowPhaseTiming"("userId", "dedupeKey");

CREATE INDEX "WorkflowPhaseTiming_userId_startedAt_id_idx"
ON "WorkflowPhaseTiming"("userId", "startedAt", "id");

CREATE INDEX "WorkflowPhaseTiming_documentId_processingRunId_phaseType_startedAt_idx"
ON "WorkflowPhaseTiming"("documentId", "processingRunId", "phaseType", "startedAt");

CREATE INDEX "WorkflowPhaseTiming_checklistRunId_phaseType_startedAt_idx"
ON "WorkflowPhaseTiming"("checklistRunId", "phaseType", "startedAt");

CREATE INDEX "WorkflowPhaseTiming_projectId_projectRunId_phaseType_startedAt_idx"
ON "WorkflowPhaseTiming"("projectId", "projectRunId", "phaseType", "startedAt");

CREATE INDEX "WorkflowPhaseTiming_projectRunDocumentId_phaseType_startedAt_idx"
ON "WorkflowPhaseTiming"("projectRunDocumentId", "phaseType", "startedAt");

CREATE INDEX "WorkflowPhaseTiming_projectMatrixCellId_phaseType_startedAt_idx"
ON "WorkflowPhaseTiming"("projectMatrixCellId", "phaseType", "startedAt");

CREATE OR REPLACE FUNCTION assert_workflow_phase_timing_scope(
  p_user_id text,
  p_document_id text,
  p_checklist_run_id text,
  p_project_id text,
  p_project_run_id text,
  p_project_run_document_id text,
  p_project_document_id text,
  p_question_id text,
  p_project_matrix_cell_id text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_document_id IS NOT NULL THEN
    PERFORM 1
    FROM "Document" d
    WHERE d.id = p_document_id
      AND d."userId" = p_user_id
    FOR SHARE OF d;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming document scope must match the owner'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_checklist_run_id IS NOT NULL THEN
    PERFORM 1
    FROM "ChecklistRun" cr
    LEFT JOIN "ChecklistQuestion" cq
      ON cq.id = p_question_id
    WHERE cr.id = p_checklist_run_id
      AND cr."userId" = p_user_id
      AND (p_document_id IS NULL OR cr."documentId" = p_document_id)
      AND (p_question_id IS NULL OR cq."templateId" = cr."templateId")
    FOR SHARE OF cr;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming checklist run scope must match the owner, document, and question'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_project_id IS NOT NULL THEN
    PERFORM 1
    FROM "Project" p
    WHERE p.id = p_project_id
      AND p."userId" = p_user_id
    FOR SHARE OF p;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming project scope must match the owner'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_project_run_id IS NOT NULL THEN
    PERFORM 1
    FROM "ProjectChecklistRun" pcr
    WHERE pcr.id = p_project_run_id
      AND pcr."userId" = p_user_id
      AND (p_project_id IS NULL OR pcr."projectId" = p_project_id)
    FOR SHARE OF pcr;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming project run scope must match the owner and project'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_project_document_id IS NOT NULL THEN
    PERFORM 1
    FROM "ProjectDocument" pd
    WHERE pd.id = p_project_document_id
      AND pd."userId" = p_user_id
      AND (p_project_id IS NULL OR pd."projectId" = p_project_id)
      AND (p_document_id IS NULL OR pd."documentId" = p_document_id)
    FOR SHARE OF pd;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming project document scope must match the owner, project, and document'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_project_run_document_id IS NOT NULL THEN
    PERFORM 1
    FROM "ProjectChecklistRunDocument" pcrd
    WHERE pcrd.id = p_project_run_document_id
      AND pcrd."userId" = p_user_id
      AND (p_project_run_id IS NULL OR pcrd."projectRunId" = p_project_run_id)
      AND (p_project_id IS NULL OR pcrd."projectId" = p_project_id)
      AND (p_project_document_id IS NULL OR pcrd."projectDocumentId" = p_project_document_id)
      AND (p_document_id IS NULL OR pcrd."documentId" = p_document_id)
    FOR SHARE OF pcrd;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming project run document scope must match the owner, project run, member document, and document'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_project_matrix_cell_id IS NOT NULL THEN
    PERFORM 1
    FROM "ProjectMatrixCell" pmc
    INNER JOIN "ProjectChecklistRun" pcr
      ON pcr.id = pmc."projectRunId"
      AND pcr."userId" = p_user_id
    WHERE pmc.id = p_project_matrix_cell_id
      AND (p_project_run_id IS NULL OR pmc."projectRunId" = p_project_run_id)
      AND (p_project_run_document_id IS NULL OR pmc."projectRunDocumentId" = p_project_run_document_id)
      AND (p_project_id IS NULL OR pmc."projectId" = p_project_id)
      AND (p_project_document_id IS NULL OR pmc."projectDocumentId" = p_project_document_id)
      AND (p_document_id IS NULL OR pmc."documentId" = p_document_id)
      AND (p_question_id IS NULL OR pmc."questionId" = p_question_id)
    FOR SHARE OF pmc, pcr;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WorkflowPhaseTiming project matrix cell scope must match the owned project run, document, and question'
        USING ERRCODE = '23514';
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION validate_workflow_phase_timing_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_workflow_phase_timing_scope(
    NEW."userId",
    NEW."documentId",
    NEW."checklistRunId",
    NEW."projectId",
    NEW."projectRunId",
    NEW."projectRunDocumentId",
    NEW."projectDocumentId",
    NEW."questionId",
    NEW."projectMatrixCellId"
  );
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "WorkflowPhaseTiming_scope_check"
AFTER INSERT OR UPDATE OF "userId", "documentId", "checklistRunId", "projectId", "projectRunId", "projectRunDocumentId", "projectDocumentId", "questionId", "projectMatrixCellId" ON "WorkflowPhaseTiming"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_workflow_phase_timing_scope();
