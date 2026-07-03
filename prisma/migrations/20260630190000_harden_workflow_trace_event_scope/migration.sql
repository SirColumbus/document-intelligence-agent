-- Harden cell-scoped workflow trace provenance.
-- Trace rows are audit material, so app code may not be the only thing that
-- keeps a project matrix cell trace tied to the owning project/document scope.

CREATE OR REPLACE FUNCTION assert_workflow_trace_project_matrix_cell_scope(
  p_user_id text,
  p_project_id text,
  p_project_run_id text,
  p_project_run_document_id text,
  p_project_document_id text,
  p_document_id text,
  p_document_run_id text,
  p_source_finding_id text,
  p_project_matrix_cell_id text,
  p_question_id text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_project_matrix_cell_id IS NULL THEN
    RETURN;
  END IF;

  IF p_user_id IS NULL
    OR p_project_id IS NULL
    OR p_project_run_id IS NULL
    OR p_project_run_document_id IS NULL
    OR p_project_document_id IS NULL
    OR p_document_id IS NULL
    OR p_source_finding_id IS NULL
    OR p_question_id IS NULL THEN
    RAISE EXCEPTION 'WorkflowTraceEvent cell-scoped rows must include owner, project, run, document, source finding, cell, and question scope'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1
  FROM "ProjectMatrixCell" pmc
  INNER JOIN "ProjectChecklistRun" pcr
    ON pcr.id = pmc."projectRunId"
    AND pcr."projectId" = pmc."projectId"
    AND pcr."userId" = p_user_id
  INNER JOIN "ProjectChecklistRunDocument" pcrd
    ON pcrd.id = pmc."projectRunDocumentId"
    AND pcrd."projectRunId" = pmc."projectRunId"
    AND pcrd."projectId" = pmc."projectId"
    AND pcrd."projectDocumentId" = pmc."projectDocumentId"
    AND pcrd."documentId" = pmc."documentId"
    AND pcrd."userId" = p_user_id
  INNER JOIN "Document" d
    ON d.id = pmc."documentId"
    AND d."userId" = p_user_id
    AND d."archivedAt" IS NULL
  INNER JOIN "Project" p
    ON p.id = pmc."projectId"
    AND p."userId" = p_user_id
    AND p."archivedAt" IS NULL
  INNER JOIN "ChecklistFinding" cf
    ON cf.id = pmc."sourceFindingId"
    AND cf."documentId" = pmc."documentId"
    AND cf."questionId" = pmc."questionId"
  INNER JOIN "ChecklistRun" cr
    ON cr.id = cf."runId"
    AND cr."documentId" = pmc."documentId"
    AND cr."userId" = p_user_id
  WHERE pmc.id = p_project_matrix_cell_id
    AND pmc."projectId" = p_project_id
    AND pmc."projectRunId" = p_project_run_id
    AND pmc."projectRunDocumentId" = p_project_run_document_id
    AND pmc."projectDocumentId" = p_project_document_id
    AND pmc."documentId" = p_document_id
    AND pmc."sourceFindingId" = p_source_finding_id
    AND pmc."questionId" = p_question_id
    AND (p_document_run_id IS NULL OR pcrd."documentRunId" = p_document_run_id)
  FOR SHARE OF pmc, pcr, pcrd, d, p, cf, cr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WorkflowTraceEvent project matrix cell scope must match the owned project run, member document, source finding, and checklist question'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION validate_workflow_trace_project_matrix_cell_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_workflow_trace_project_matrix_cell_scope(
    NEW."userId",
    NEW."projectId",
    NEW."projectRunId",
    NEW."projectRunDocumentId",
    NEW."projectDocumentId",
    NEW."documentId",
    NEW."documentRunId",
    NEW."sourceFindingId",
    NEW."projectMatrixCellId",
    NEW."questionId"
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_matrix_cell_workflow_trace_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."projectRunId" IS NOT DISTINCT FROM OLD."projectRunId"
    AND NEW."projectRunDocumentId" IS NOT DISTINCT FROM OLD."projectRunDocumentId"
    AND NEW."projectId" IS NOT DISTINCT FROM OLD."projectId"
    AND NEW."projectDocumentId" IS NOT DISTINCT FROM OLD."projectDocumentId"
    AND NEW."documentId" IS NOT DISTINCT FROM OLD."documentId"
    AND NEW."sourceFindingId" IS NOT DISTINCT FROM OLD."sourceFindingId"
    AND NEW."questionId" IS NOT DISTINCT FROM OLD."questionId" THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "WorkflowTraceEvent" wte
    WHERE wte."projectMatrixCellId" = NEW.id
    FOR SHARE OF wte
  ) THEN
    RAISE EXCEPTION 'ProjectMatrixCell source proof or project scope cannot change while workflow trace events exist'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_run_document_workflow_trace_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."projectRunId" IS NOT DISTINCT FROM OLD."projectRunId"
    AND NEW."projectId" IS NOT DISTINCT FROM OLD."projectId"
    AND NEW."documentId" IS NOT DISTINCT FROM OLD."documentId"
    AND NEW."projectDocumentId" IS NOT DISTINCT FROM OLD."projectDocumentId"
    AND NEW."documentRunId" IS NOT DISTINCT FROM OLD."documentRunId"
    AND NEW."userId" IS NOT DISTINCT FROM OLD."userId" THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "WorkflowTraceEvent" wte
    WHERE wte."projectRunDocumentId" = NEW.id
    FOR SHARE OF wte
  ) THEN
    RAISE EXCEPTION 'ProjectChecklistRunDocument source scope cannot change while workflow trace events exist'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_checklist_finding_workflow_trace_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."runId" IS NOT DISTINCT FROM OLD."runId"
    AND NEW."documentId" IS NOT DISTINCT FROM OLD."documentId"
    AND NEW."questionId" IS NOT DISTINCT FROM OLD."questionId" THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "WorkflowTraceEvent" wte
    WHERE wte."sourceFindingId" = NEW.id
    FOR SHARE OF wte
  ) THEN
    RAISE EXCEPTION 'ChecklistFinding source scope cannot change while workflow trace events exist'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "WorkflowTraceEvent_project_matrix_cell_scope_check"
AFTER INSERT OR UPDATE OF "userId", "projectId", "projectRunId", "projectRunDocumentId", "projectDocumentId", "documentId", "documentRunId", "sourceFindingId", "projectMatrixCellId", "questionId" ON "WorkflowTraceEvent"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_workflow_trace_project_matrix_cell_scope();

CREATE CONSTRAINT TRIGGER "ProjectMatrixCell_workflow_trace_scope_check"
AFTER UPDATE OF "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "sourceFindingId", "questionId" ON "ProjectMatrixCell"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_matrix_cell_workflow_trace_scope_change();

CREATE CONSTRAINT TRIGGER "ProjectChecklistRunDocument_workflow_trace_scope_check"
AFTER UPDATE OF "projectRunId", "projectId", "documentId", "projectDocumentId", "documentRunId", "userId" ON "ProjectChecklistRunDocument"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_run_document_workflow_trace_scope_change();

CREATE CONSTRAINT TRIGGER "ChecklistFinding_workflow_trace_scope_check"
AFTER UPDATE OF "runId", "documentId", "questionId" ON "ChecklistFinding"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_checklist_finding_workflow_trace_scope_change();
