BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE OR REPLACE FUNCTION match_project_document_chunks(
  p_user_id text,
  p_project_id text,
  p_query_embedding vector(1024),
  p_match_count integer DEFAULT 8,
  p_min_similarity double precision DEFAULT 0,
  p_document_id text DEFAULT NULL
)
RETURNS TABLE (
  id text,
  "projectId" text,
  "projectDocumentId" text,
  "documentId" text,
  content text,
  "pageNumber" integer,
  section text,
  "position" integer,
  similarity double precision
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    dc.id,
    pd."projectId",
    pd.id AS "projectDocumentId",
    dc."documentId",
    dc.content,
    dc."pageNumber",
    dc.section,
    dc.position,
    1 - (dc.embedding <=> p_query_embedding) AS similarity
  FROM "ProjectDocument" pd
  INNER JOIN "Project" p
    ON p.id = pd."projectId"
    AND p."userId" = p_user_id
    AND p."archivedAt" IS NULL
  INNER JOIN "Document" d
    ON d.id = pd."documentId"
    AND d."userId" = p_user_id
    AND d."archivedAt" IS NULL
  INNER JOIN "DocumentChunk" dc
    ON dc."documentId" = d.id
  WHERE pd."userId" = p_user_id
    AND pd."projectId" = p_project_id
    AND (p_document_id IS NULL OR pd."documentId" = p_document_id)
    AND dc.embedding IS NOT NULL
    AND 1 - (dc.embedding <=> p_query_embedding) >= p_min_similarity
  ORDER BY dc.embedding <=> p_query_embedding, dc.position ASC
  LIMIT LEAST(GREATEST(p_match_count, 0), 50);
$$;

COMMIT;
