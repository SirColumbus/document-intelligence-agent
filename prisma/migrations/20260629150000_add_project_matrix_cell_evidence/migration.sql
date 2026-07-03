-- Add project-scoped evidence records for matrix cells.
-- Evidence source proof is populated from the matrix cell, source checklist
-- citation, and document chunk so project evidence cannot cite documents
-- outside the project checklist run or invent uncited evidence.

CREATE TABLE "ProjectMatrixCellEvidence" (
  "id" TEXT NOT NULL,
  "cellId" TEXT NOT NULL,
  "projectRunId" TEXT NOT NULL,
  "projectRunDocumentId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "projectDocumentId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "chunkId" TEXT NOT NULL,
  "citationIndex" INTEGER NOT NULL,
  "quotedText" TEXT NOT NULL,
  "pageNumber" INTEGER,
  "section" TEXT,
  "chunkPosition" INTEGER NOT NULL,
  "chunkContentHash" TEXT NOT NULL,
  "relevanceScore" DOUBLE PRECISION,
  "verified" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ProjectMatrixCellEvidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectMatrixCellEvidence_chunkContentHash_sha256_check" CHECK ("chunkContentHash" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "ProjectMatrixCellEvidence_cellId_citationIndex_key" ON "ProjectMatrixCellEvidence"("cellId", "citationIndex");
CREATE INDEX "ProjectMatrixCellEvidence_projectId_projectRunId_idx" ON "ProjectMatrixCellEvidence"("projectId", "projectRunId");
CREATE INDEX "ProjectMatrixCellEvidence_projectRunDocumentId_idx" ON "ProjectMatrixCellEvidence"("projectRunDocumentId");
CREATE INDEX "ProjectMatrixCellEvidence_projectDocumentId_idx" ON "ProjectMatrixCellEvidence"("projectDocumentId");
CREATE INDEX "ProjectMatrixCellEvidence_documentId_idx" ON "ProjectMatrixCellEvidence"("documentId");
CREATE INDEX "ProjectMatrixCellEvidence_chunkId_idx" ON "ProjectMatrixCellEvidence"("chunkId");

ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_cellId_fkey" FOREIGN KEY ("cellId") REFERENCES "ProjectMatrixCell"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_projectRunId_fkey" FOREIGN KEY ("projectRunId") REFERENCES "ProjectChecklistRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_projectRunDocumentId_fkey" FOREIGN KEY ("projectRunDocumentId") REFERENCES "ProjectChecklistRunDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_projectDocumentId_fkey" FOREIGN KEY ("projectDocumentId") REFERENCES "ProjectDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMatrixCellEvidence" ADD CONSTRAINT "ProjectMatrixCellEvidence_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "DocumentChunk"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION project_matrix_cell_evidence_chunk_content_hash(p_content text)
RETURNS text
LANGUAGE sql
STABLE
STRICT
AS $$
  SELECT encode(sha256(convert_to(p_content, 'UTF8')), 'hex');
$$;

CREATE OR REPLACE FUNCTION populate_project_matrix_cell_evidence_source_proof()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_project_run_id text;
  resolved_project_run_document_id text;
  resolved_project_id text;
  resolved_project_document_id text;
  resolved_document_id text;
  resolved_quoted_text text;
  resolved_chunk_position integer;
  resolved_page_number integer;
  resolved_section text;
  resolved_chunk_content_hash text;
  resolved_relevance_score double precision;
  resolved_verified boolean;
BEGIN
  SELECT
    pmc."projectRunId",
    pmc."projectRunDocumentId",
    pmc."projectId",
    pmc."projectDocumentId",
    pmc."documentId",
    cfc."quotedText",
    cfc."chunkPosition",
    cfc."pageNumber",
    cfc.section,
    cfc."chunkContentHash",
    cfc."relevanceScore",
    cfc.verified
  INTO
    resolved_project_run_id,
    resolved_project_run_document_id,
    resolved_project_id,
    resolved_project_document_id,
    resolved_document_id,
    resolved_quoted_text,
    resolved_chunk_position,
    resolved_page_number,
    resolved_section,
    resolved_chunk_content_hash,
    resolved_relevance_score,
    resolved_verified
  FROM "ProjectMatrixCell" pmc
  INNER JOIN "ProjectChecklistRun" pcr
    ON pcr.id = pmc."projectRunId"
    AND pcr."projectId" = pmc."projectId"
  INNER JOIN "ProjectChecklistRunDocument" pcrd
    ON pcrd.id = pmc."projectRunDocumentId"
    AND pcrd."projectRunId" = pmc."projectRunId"
    AND pcrd."projectId" = pmc."projectId"
    AND pcrd."projectDocumentId" = pmc."projectDocumentId"
    AND pcrd."documentId" = pmc."documentId"
    AND pcrd."userId" = pcr."userId"
  INNER JOIN "ProjectDocument" pd
    ON pd.id = pmc."projectDocumentId"
    AND pd."projectId" = pmc."projectId"
    AND pd."documentId" = pmc."documentId"
    AND pd."userId" = pcr."userId"
  INNER JOIN "Document" d
    ON d.id = pmc."documentId"
    AND d."userId" = pcr."userId"
    AND d."archivedAt" IS NULL
  INNER JOIN "Project" p
    ON p.id = pmc."projectId"
    AND p."userId" = pcr."userId"
    AND p."archivedAt" IS NULL
  INNER JOIN "ChecklistFindingCitation" cfc
    ON cfc."findingId" = pmc."sourceFindingId"
    AND cfc."documentId" = pmc."documentId"
    AND cfc."chunkId" = NEW."chunkId"
    AND cfc."citationIndex" = NEW."citationIndex"
  INNER JOIN "DocumentChunk" dc
    ON dc.id = cfc."chunkId"
    AND dc."documentId" = pmc."documentId"
    AND project_matrix_cell_evidence_chunk_content_hash(dc.content) = cfc."chunkContentHash"
  WHERE pmc.id = NEW."cellId"
  FOR SHARE OF pmc, pcr, pcrd, pd, d, p, cfc, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ProjectMatrixCellEvidence source proof cannot be resolved from an owned project cell, source checklist citation, and member document chunk'
      USING ERRCODE = '23514';
  END IF;

  NEW."projectRunId" := resolved_project_run_id;
  NEW."projectRunDocumentId" := resolved_project_run_document_id;
  NEW."projectId" := resolved_project_id;
  NEW."projectDocumentId" := resolved_project_document_id;
  NEW."documentId" := resolved_document_id;
  NEW."quotedText" := resolved_quoted_text;
  NEW."chunkPosition" := resolved_chunk_position;
  NEW."pageNumber" := resolved_page_number;
  NEW."section" := resolved_section;
  NEW."chunkContentHash" := resolved_chunk_content_hash;
  NEW."relevanceScore" := resolved_relevance_score;
  NEW."verified" := resolved_verified;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION assert_project_matrix_cell_evidence_source_integrity(
  p_cell_id text,
  p_chunk_id text,
  p_citation_index integer,
  p_project_run_id text,
  p_project_run_document_id text,
  p_project_id text,
  p_project_document_id text,
  p_document_id text,
  p_quoted_text text,
  p_chunk_position integer,
  p_page_number integer,
  p_section text,
  p_chunk_content_hash text,
  p_relevance_score double precision,
  p_verified boolean
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_cell_id IS NULL
    OR p_chunk_id IS NULL
    OR p_citation_index IS NULL
    OR p_project_run_id IS NULL
    OR p_project_run_document_id IS NULL
    OR p_project_id IS NULL
    OR p_project_document_id IS NULL
    OR p_document_id IS NULL
    OR p_quoted_text IS NULL
    OR p_chunk_position IS NULL
    OR p_chunk_content_hash IS NULL
    OR p_verified IS NULL THEN
    RAISE EXCEPTION 'ProjectMatrixCellEvidence must include cell, citation index, project scope, chunk, and source proof'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1
  FROM "ProjectMatrixCell" pmc
  INNER JOIN "ProjectChecklistRun" pcr
    ON pcr.id = pmc."projectRunId"
    AND pcr."projectId" = pmc."projectId"
  INNER JOIN "ProjectChecklistRunDocument" pcrd
    ON pcrd.id = pmc."projectRunDocumentId"
    AND pcrd."projectRunId" = pmc."projectRunId"
    AND pcrd."projectId" = pmc."projectId"
    AND pcrd."projectDocumentId" = pmc."projectDocumentId"
    AND pcrd."documentId" = pmc."documentId"
    AND pcrd."userId" = pcr."userId"
  INNER JOIN "ProjectDocument" pd
    ON pd.id = pmc."projectDocumentId"
    AND pd."projectId" = pmc."projectId"
    AND pd."documentId" = pmc."documentId"
    AND pd."userId" = pcr."userId"
  INNER JOIN "Document" d
    ON d.id = pmc."documentId"
    AND d."userId" = pcr."userId"
    AND d."archivedAt" IS NULL
  INNER JOIN "Project" p
    ON p.id = pmc."projectId"
    AND p."userId" = pcr."userId"
    AND p."archivedAt" IS NULL
  INNER JOIN "ChecklistFindingCitation" cfc
    ON cfc."findingId" = pmc."sourceFindingId"
    AND cfc."documentId" = pmc."documentId"
    AND cfc."chunkId" = p_chunk_id
    AND cfc."citationIndex" = p_citation_index
  INNER JOIN "DocumentChunk" dc
    ON dc.id = cfc."chunkId"
    AND dc."documentId" = pmc."documentId"
  WHERE pmc.id = p_cell_id
    AND pmc."projectRunId" = p_project_run_id
    AND pmc."projectRunDocumentId" = p_project_run_document_id
    AND pmc."projectId" = p_project_id
    AND pmc."projectDocumentId" = p_project_document_id
    AND pmc."documentId" = p_document_id
    AND cfc."quotedText" = p_quoted_text
    AND cfc."chunkPosition" = p_chunk_position
    AND cfc."pageNumber" IS NOT DISTINCT FROM p_page_number
    AND cfc.section IS NOT DISTINCT FROM p_section
    AND cfc."chunkContentHash" = p_chunk_content_hash
    AND cfc."relevanceScore" IS NOT DISTINCT FROM p_relevance_score
    AND cfc.verified = p_verified
    AND project_matrix_cell_evidence_chunk_content_hash(dc.content) = p_chunk_content_hash
  FOR SHARE OF pmc, pcr, pcrd, pd, d, p, cfc, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ProjectMatrixCellEvidence source proof must match the project run, membership, source checklist citation, cited document chunk, and cited chunk content'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_matrix_cell_evidence_source_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_project_matrix_cell_evidence_source_integrity(
    NEW."cellId",
    NEW."chunkId",
    NEW."citationIndex",
    NEW."projectRunId",
    NEW."projectRunDocumentId",
    NEW."projectId",
    NEW."projectDocumentId",
    NEW."documentId",
    NEW."quotedText",
    NEW."chunkPosition",
    NEW."pageNumber",
    NEW."section",
    NEW."chunkContentHash",
    NEW."relevanceScore",
    NEW."verified"
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_matrix_cell_evidence_scope_change()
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
    FROM "ProjectMatrixCellEvidence" pmce
    WHERE pmce."cellId" = NEW.id
    FOR SHARE OF pmce
  ) THEN
    RAISE EXCEPTION 'ProjectMatrixCell source proof or project scope cannot change while project evidence exists'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_run_document_evidence_scope_change()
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
    FROM "ProjectMatrixCellEvidence" pmce
    WHERE pmce."projectRunDocumentId" = NEW.id
    FOR SHARE OF pmce
  ) THEN
    RAISE EXCEPTION 'ProjectChecklistRunDocument source scope cannot change while project matrix evidence exists'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_project_document_evidence_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."projectId" IS NOT DISTINCT FROM OLD."projectId"
    AND NEW."documentId" IS NOT DISTINCT FROM OLD."documentId"
    AND NEW."userId" IS NOT DISTINCT FROM OLD."userId" THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ProjectMatrixCellEvidence" pmce
    WHERE pmce."projectDocumentId" = NEW.id
    FOR SHARE OF pmce
  ) THEN
    RAISE EXCEPTION 'ProjectDocument source scope cannot change while project matrix evidence exists'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_document_chunk_project_matrix_evidence_scope_change()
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
    FROM "ProjectMatrixCellEvidence" pmce
    WHERE pmce."chunkId" = NEW.id
    FOR SHARE OF pmce
  ) THEN
    RAISE EXCEPTION 'DocumentChunk source fields cannot change while cited by project matrix evidence. Create a new chunk version or delete dependent evidence first.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_checklist_citation_project_matrix_evidence_source_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."findingId" IS NOT DISTINCT FROM OLD."findingId"
    AND NEW."documentId" IS NOT DISTINCT FROM OLD."documentId"
    AND NEW."chunkId" IS NOT DISTINCT FROM OLD."chunkId"
    AND NEW."citationIndex" IS NOT DISTINCT FROM OLD."citationIndex"
    AND NEW."quotedText" IS NOT DISTINCT FROM OLD."quotedText"
    AND NEW."pageNumber" IS NOT DISTINCT FROM OLD."pageNumber"
    AND NEW.section IS NOT DISTINCT FROM OLD.section
    AND NEW."chunkPosition" IS NOT DISTINCT FROM OLD."chunkPosition"
    AND NEW."chunkContentHash" IS NOT DISTINCT FROM OLD."chunkContentHash"
    AND NEW."relevanceScore" IS NOT DISTINCT FROM OLD."relevanceScore"
    AND NEW.verified IS NOT DISTINCT FROM OLD.verified THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "ProjectMatrixCellEvidence" pmce
    INNER JOIN "ProjectMatrixCell" pmc
      ON pmc.id = pmce."cellId"
    WHERE pmc."sourceFindingId" = OLD."findingId"
      AND pmce."chunkId" = OLD."chunkId"
      AND pmce."citationIndex" = OLD."citationIndex"
    FOR SHARE OF pmce, pmc
  ) THEN
    RAISE EXCEPTION 'ChecklistFindingCitation source fields cannot change while copied into project matrix evidence'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ProjectMatrixCellEvidence_source_proof_populate"
BEFORE INSERT OR UPDATE OF "cellId", "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "chunkId", "citationIndex", "quotedText", "chunkPosition", "pageNumber", section, "chunkContentHash", "relevanceScore", verified ON "ProjectMatrixCellEvidence"
FOR EACH ROW
EXECUTE FUNCTION populate_project_matrix_cell_evidence_source_proof();

CREATE CONSTRAINT TRIGGER "ProjectMatrixCellEvidence_source_integrity_check"
AFTER INSERT OR UPDATE OF "cellId", "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "chunkId", "citationIndex", "quotedText", "chunkPosition", "pageNumber", section, "chunkContentHash", "relevanceScore", verified ON "ProjectMatrixCellEvidence"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_matrix_cell_evidence_source_integrity();

CREATE CONSTRAINT TRIGGER "ProjectMatrixCell_evidence_scope_check"
AFTER UPDATE OF "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "sourceFindingId", "questionId" ON "ProjectMatrixCell"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_matrix_cell_evidence_scope_change();

CREATE CONSTRAINT TRIGGER "ProjectChecklistRunDocument_project_matrix_evidence_scope_check"
AFTER UPDATE OF "projectRunId", "projectId", "documentId", "projectDocumentId", "documentRunId", "userId" ON "ProjectChecklistRunDocument"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_run_document_evidence_scope_change();

CREATE CONSTRAINT TRIGGER "ProjectDocument_project_matrix_evidence_scope_check"
AFTER UPDATE OF "projectId", "documentId", "userId" ON "ProjectDocument"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_project_document_evidence_scope_change();

CREATE CONSTRAINT TRIGGER "DocumentChunk_project_matrix_evidence_scope_check"
AFTER UPDATE OF "documentId", content, position, "pageNumber", section ON "DocumentChunk"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_document_chunk_project_matrix_evidence_scope_change();

CREATE CONSTRAINT TRIGGER "ChecklistFindingCitation_project_matrix_evidence_source_check"
AFTER UPDATE OF "findingId", "documentId", "chunkId", "citationIndex", "quotedText", "pageNumber", section, "chunkPosition", "chunkContentHash", "relevanceScore", verified ON "ChecklistFindingCitation"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_checklist_citation_project_matrix_evidence_source_change();
