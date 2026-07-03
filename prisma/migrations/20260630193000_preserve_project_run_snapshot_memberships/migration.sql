-- Preserve project checklist run membership snapshots after project membership removal.
-- ProjectChecklistRunDocument.projectDocumentId, ProjectMatrixCell.projectDocumentId,
-- and ProjectMatrixCellEvidence.projectDocumentId are historical snapshot ids. They
-- must not be nulled or cascaded when a ProjectDocument membership is later removed.

ALTER TABLE "ProjectChecklistRunDocument" DROP CONSTRAINT IF EXISTS "ProjectChecklistRunDocument_projectDocumentId_fkey";
ALTER TABLE "ProjectMatrixCell" DROP CONSTRAINT IF EXISTS "ProjectMatrixCell_projectDocumentId_fkey";
ALTER TABLE "ProjectMatrixCellEvidence" DROP CONSTRAINT IF EXISTS "ProjectMatrixCellEvidence_projectDocumentId_fkey";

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
  FOR SHARE OF pcrd, pcr, p, d, cf, cr, cq;

  IF NOT FOUND OR resolved_project_document_id IS NULL THEN
    RAISE EXCEPTION 'ProjectMatrixCell must reference an owned project run document snapshot and source finding'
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
  FOR SHARE OF pmc, pcr, pcrd, d, p, cfc, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ProjectMatrixCellEvidence source proof cannot be resolved from an owned project cell snapshot, source checklist citation, and member document chunk'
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
  FOR SHARE OF pmc, pcr, pcrd, d, p, cfc, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ProjectMatrixCellEvidence source proof must match the project run, membership snapshot, source checklist citation, cited document chunk, and cited chunk content'
      USING ERRCODE = '23514';
  END IF;
END;
$$;
