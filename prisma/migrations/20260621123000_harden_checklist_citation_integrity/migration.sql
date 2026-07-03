-- Harden checklist citation source integrity.
-- This intentionally validates existing rows before installing triggers so bad
-- citation audit data cannot be silently preserved.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

LOCK TABLE "ChecklistFindingCitation", "ChecklistFinding", "ChecklistRun", "DocumentChunk", "Document" IN SHARE ROW EXCLUSIVE MODE;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION checklist_finding_citation_chunk_content_hash(p_content text)
RETURNS text
LANGUAGE sql
STABLE
STRICT
AS $$
  SELECT encode(sha256(convert_to(p_content, 'UTF8')), 'hex');
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "ChecklistFinding" cf
    INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
    WHERE cf."documentId" <> cr."documentId"
  ) THEN
    RAISE EXCEPTION 'ChecklistFinding contains rows whose documentId does not match the checklist run document'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ChecklistFindingCitation" cfc
    INNER JOIN "ChecklistFinding" cf ON cf.id = cfc."findingId"
    INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
    INNER JOIN "DocumentChunk" dc ON dc.id = cfc."chunkId"
    WHERE cfc."documentId" <> cf."documentId"
      OR cfc."documentId" <> cr."documentId"
      OR dc."documentId" <> cr."documentId"
      OR cfc."chunkContentHash" <> checklist_finding_citation_chunk_content_hash(dc.content)
  ) THEN
    RAISE EXCEPTION 'ChecklistFindingCitation contains rows with invalid finding, run, chunk, or source-hash proof'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

ALTER TABLE "ChecklistFindingCitation"
  ADD CONSTRAINT "ChecklistFindingCitation_chunkContentHash_sha256_check"
  CHECK ("chunkContentHash" ~ '^[0-9a-f]{64}$') NOT VALID;

ALTER TABLE "ChecklistFindingCitation" VALIDATE CONSTRAINT "ChecklistFindingCitation_chunkContentHash_sha256_check";

CREATE OR REPLACE FUNCTION assert_checklist_finding_source_integrity(
  p_finding_id text,
  p_document_id text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_finding_id IS NULL OR p_document_id IS NULL THEN
    RAISE EXCEPTION 'ChecklistFinding must include runId and documentId source proof'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1
  FROM "ChecklistFinding" cf
  INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
  WHERE cf.id = p_finding_id
    AND cf."documentId" = p_document_id
    AND cr."documentId" = p_document_id
  FOR SHARE OF cf, cr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ChecklistFinding documentId must match its checklist run document'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION populate_checklist_finding_source_proof()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_document_id text;
BEGIN
  SELECT cr."documentId"
  INTO resolved_document_id
  FROM "ChecklistRun" cr
  WHERE cr.id = NEW."runId"
  FOR SHARE OF cr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ChecklistFinding source proof cannot be resolved from the checklist run'
      USING ERRCODE = '23514';
  END IF;

  NEW."documentId" := resolved_document_id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_checklist_finding_source_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_checklist_finding_source_integrity(NEW.id, NEW."documentId");
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION assert_checklist_finding_citation_source_integrity(
  p_finding_id text,
  p_chunk_id text,
  p_document_id text,
  p_chunk_content_hash text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_finding_id IS NULL
    OR p_chunk_id IS NULL
    OR p_document_id IS NULL
    OR p_chunk_content_hash IS NULL THEN
    RAISE EXCEPTION 'ChecklistFindingCitation must include findingId, documentId, chunkId, and chunkContentHash'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1
  FROM "ChecklistFinding" cf
  INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
  INNER JOIN "DocumentChunk" dc ON dc.id = p_chunk_id
  WHERE cf.id = p_finding_id
    AND cf."documentId" = p_document_id
    AND cr."documentId" = p_document_id
    AND dc."documentId" = p_document_id
    AND checklist_finding_citation_chunk_content_hash(dc.content) = p_chunk_content_hash
  FOR SHARE OF cf, cr, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ChecklistFindingCitation source proof must match the finding, checklist run document, cited chunk document, and cited chunk content'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION populate_checklist_finding_citation_source_proof()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_document_id text;
  resolved_chunk_content_hash text;
BEGIN
  SELECT
    cr."documentId",
    checklist_finding_citation_chunk_content_hash(dc.content)
  INTO resolved_document_id, resolved_chunk_content_hash
  FROM "ChecklistFinding" cf
  INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
  INNER JOIN "DocumentChunk" dc ON dc.id = NEW."chunkId"
  WHERE cf.id = NEW."findingId"
    AND cf."documentId" = cr."documentId"
    AND dc."documentId" = cr."documentId"
  FOR SHARE OF cf, cr, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ChecklistFindingCitation source proof cannot be resolved from the finding, checklist run, and cited chunk'
      USING ERRCODE = '23514';
  END IF;

  NEW."documentId" := resolved_document_id;
  NEW."chunkContentHash" := resolved_chunk_content_hash;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_checklist_finding_citation_source_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_checklist_finding_citation_source_integrity(
    NEW."findingId",
    NEW."chunkId",
    NEW."documentId",
    NEW."chunkContentHash"
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_checklist_run_citation_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."documentId" IS NOT DISTINCT FROM OLD."documentId" THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ChecklistFinding" cf
    WHERE cf."runId" = NEW.id
    FOR SHARE OF cf
  ) THEN
    RAISE EXCEPTION 'ChecklistRun documentId cannot change while checklist findings or citations exist'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_checklist_finding_citation_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."runId" IS NOT DISTINCT FROM OLD."runId"
    AND NEW."documentId" IS NOT DISTINCT FROM OLD."documentId" THEN
    RETURN NEW;
  END IF;

  PERFORM 1
  FROM "ChecklistFindingCitation" cfc
  INNER JOIN "DocumentChunk" dc ON dc.id = cfc."chunkId"
  WHERE cfc."findingId" = NEW.id
    AND (
      cfc."documentId" <> NEW."documentId"
      OR dc."documentId" <> NEW."documentId"
      OR cfc."chunkContentHash" <> checklist_finding_citation_chunk_content_hash(dc.content)
    )
  FOR SHARE OF cfc, dc;

  IF FOUND THEN
    RAISE EXCEPTION 'ChecklistFinding runId or documentId change would make existing citations reference another document or chunk version'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_document_chunk_checklist_citation_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."documentId" IS NOT DISTINCT FROM OLD."documentId"
    AND NEW.content IS NOT DISTINCT FROM OLD.content
    AND NEW.position IS NOT DISTINCT FROM OLD.position
    AND NEW."pageNumber" IS NOT DISTINCT FROM OLD."pageNumber"
    AND NEW.section IS NOT DISTINCT FROM OLD.section THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ChecklistFindingCitation" cfc
    WHERE cfc."chunkId" = NEW.id
    FOR SHARE OF cfc
  ) THEN
    RAISE EXCEPTION 'DocumentChunk source fields cannot change while cited by checklist findings. Create a new chunk version or delete dependent citations first.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "ChecklistFinding_source_proof_populate" ON "ChecklistFinding";
CREATE TRIGGER "ChecklistFinding_source_proof_populate"
BEFORE INSERT OR UPDATE OF "runId", "documentId" ON "ChecklistFinding"
FOR EACH ROW
EXECUTE FUNCTION populate_checklist_finding_source_proof();

DROP TRIGGER IF EXISTS "ChecklistFinding_source_integrity_check" ON "ChecklistFinding";
CREATE CONSTRAINT TRIGGER "ChecklistFinding_source_integrity_check"
AFTER INSERT OR UPDATE OF "runId", "documentId" ON "ChecklistFinding"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_checklist_finding_source_integrity();

DROP TRIGGER IF EXISTS "ChecklistFindingCitation_source_proof_populate" ON "ChecklistFindingCitation";
CREATE TRIGGER "ChecklistFindingCitation_source_proof_populate"
BEFORE INSERT OR UPDATE OF "findingId", "documentId", "chunkId", "chunkContentHash" ON "ChecklistFindingCitation"
FOR EACH ROW
EXECUTE FUNCTION populate_checklist_finding_citation_source_proof();

DROP TRIGGER IF EXISTS "ChecklistFindingCitation_source_integrity_check" ON "ChecklistFindingCitation";
CREATE CONSTRAINT TRIGGER "ChecklistFindingCitation_source_integrity_check"
AFTER INSERT OR UPDATE OF "findingId", "documentId", "chunkId", "chunkContentHash" ON "ChecklistFindingCitation"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_checklist_finding_citation_source_integrity();

DROP TRIGGER IF EXISTS "ChecklistRun_citation_scope_check" ON "ChecklistRun";
CREATE CONSTRAINT TRIGGER "ChecklistRun_citation_scope_check"
AFTER UPDATE OF "documentId" ON "ChecklistRun"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_checklist_run_citation_scope_change();

DROP TRIGGER IF EXISTS "ChecklistFinding_citation_scope_check" ON "ChecklistFinding";
CREATE CONSTRAINT TRIGGER "ChecklistFinding_citation_scope_check"
AFTER UPDATE OF "runId", "documentId" ON "ChecklistFinding"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_checklist_finding_citation_scope_change();

DROP TRIGGER IF EXISTS "DocumentChunk_checklist_citation_scope_check" ON "DocumentChunk";
CREATE CONSTRAINT TRIGGER "DocumentChunk_checklist_citation_scope_check"
AFTER UPDATE OF "documentId", content, position, "pageNumber", section ON "DocumentChunk"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_document_chunk_checklist_citation_scope_change();

COMMIT;
