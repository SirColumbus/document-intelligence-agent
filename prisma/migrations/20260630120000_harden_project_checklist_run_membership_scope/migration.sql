-- Harden project checklist run document membership scope.
-- The original trigger populated membership on project/document/user changes.
-- Recreate it so direct projectDocumentId changes also fail closed through the
-- same current owned ProjectDocument membership lookup.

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

DROP TRIGGER IF EXISTS "ProjectChecklistRunDocument_membership_populate" ON "ProjectChecklistRunDocument";

CREATE TRIGGER "ProjectChecklistRunDocument_membership_populate"
BEFORE INSERT OR UPDATE OF "projectRunId", "projectId", "documentId", "projectDocumentId", "userId" ON "ProjectChecklistRunDocument"
FOR EACH ROW
EXECUTE FUNCTION populate_project_checklist_run_document_membership();
