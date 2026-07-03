BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

LOCK TABLE "DocumentChunk" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "DocumentChunk"
    WHERE "embedding" IS NOT NULL
      AND "embeddingVector" IS NULL
      AND document_chunk_json_embedding_to_vector("embedding") IS NULL
  ) THEN
    RAISE EXCEPTION 'DocumentChunk contains non-null JSON embeddings that cannot be converted to vector(1024). Repair or re-embed those chunks before applying this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "DocumentChunk"
    WHERE "embedding" IS NOT NULL
      AND "embeddingVector" IS NULL
      AND document_chunk_json_embedding_to_vector("embedding") IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'DocumentChunk embedding vector backfill is incomplete. Run SELECT backfill_document_chunk_embedding_vectors(<batch_size>) until it returns 0 before applying this migration.';
  END IF;
END $$;

DROP INDEX IF EXISTS "DocumentChunk_embedding_backfill_candidates_idx";

DROP TRIGGER IF EXISTS "DocumentChunk_embedding_vector_sync" ON "DocumentChunk";
DROP FUNCTION IF EXISTS sync_document_chunk_embedding_vector();

ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embeddingJson";
ALTER TABLE "DocumentChunk" RENAME COLUMN "embeddingVector" TO "embedding";
ALTER INDEX IF EXISTS "DocumentChunk_embeddingVector_hnsw_idx" RENAME TO "DocumentChunk_embedding_hnsw_idx";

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
  "position" integer,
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
  WHERE dc."documentId" = p_document_id
    AND d."userId" = p_user_id
    AND dc.embedding IS NOT NULL
    AND 1 - (dc.embedding <=> p_query_embedding) >= p_min_similarity
  ORDER BY dc.embedding <=> p_query_embedding, dc.position ASC
  LIMIT LEAST(GREATEST(p_match_count, 0), 50);
$$;

COMMIT;
