-- Manual production repair for environments where DocumentChunk.embedding
-- already exists as vector(1536). Do not convert legacy 1536-dimensional
-- embeddings to 1024 dimensions. This preserves them in embedding1536 for
-- rollback/audit, creates a fresh vector(1024) application column, and requires
-- operators to re-embed existing chunks with the configured Voyage model.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

LOCK TABLE "DocumentChunk" IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  embedding_column_type text;
BEGIN
  SELECT format_type(attribute.atttypid, attribute.atttypmod)
  INTO embedding_column_type
  FROM pg_attribute attribute
  WHERE attribute.attrelid = '"DocumentChunk"'::regclass
    AND attribute.attname = 'embedding'
    AND NOT attribute.attisdropped;

  IF embedding_column_type = 'vector(1024)' THEN
    RAISE NOTICE 'DocumentChunk.embedding is already vector(1024); no 1536-to-1024 repair is required.';
    RETURN;
  END IF;

  IF embedding_column_type IS DISTINCT FROM 'vector(1536)' THEN
    RAISE EXCEPTION 'DocumentChunk.embedding repair expected vector(1536) or vector(1024), found %.',
      COALESCE(embedding_column_type, 'missing');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_attribute attribute
    WHERE attribute.attrelid = '"DocumentChunk"'::regclass
      AND attribute.attname = 'embedding1536'
      AND NOT attribute.attisdropped
  ) THEN
    RAISE EXCEPTION 'DocumentChunk.embedding1536 already exists. Stop and inspect the prior vector-dimension repair attempt before continuing.';
  END IF;

  EXECUTE 'DROP INDEX IF EXISTS "DocumentChunk_embedding_hnsw_idx"';
  EXECUTE 'DROP FUNCTION IF EXISTS match_document_chunks(text,text,vector,integer,double precision)';
  EXECUTE 'ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embedding1536"';
  EXECUTE 'ALTER TABLE "DocumentChunk" ADD COLUMN "embedding" vector(1024)';
  EXECUTE 'COMMENT ON COLUMN "DocumentChunk"."embedding1536" IS ''Legacy 1536-dimensional embeddings retained only for rollback or audit. Do not query them from application code.''';
END $$;

CREATE OR REPLACE FUNCTION match_document_chunks(
  p_user_id text,
  p_document_id text,
  p_query_embedding vector(1024),
  p_match_count integer DEFAULT 8,
  p_min_similarity double precision DEFAULT 0
)
RETURNS TABLE (
  id text,
  "documentId" text,
  content text,
  "pageNumber" integer,
  section text,
  position integer,
  similarity double precision
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    dc.id,
    dc."documentId",
    dc.content,
    dc."pageNumber",
    dc.section,
    dc.position,
    1 - (dc.embedding <=> p_query_embedding) AS similarity
  FROM "DocumentChunk" dc
  INNER JOIN "Document" d ON d.id = dc."documentId"
  WHERE d."userId" = p_user_id
    AND dc."documentId" = p_document_id
    AND dc.embedding IS NOT NULL
    AND 1 - (dc.embedding <=> p_query_embedding) >= p_min_similarity
  ORDER BY dc.embedding <=> p_query_embedding, dc.position ASC
  LIMIT LEAST(GREATEST(p_match_count, 1), 20);
$$;

COMMIT;
