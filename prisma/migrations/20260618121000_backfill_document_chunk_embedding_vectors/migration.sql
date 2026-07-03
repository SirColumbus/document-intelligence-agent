CREATE OR REPLACE FUNCTION backfill_document_chunk_embedding_vectors(p_batch_size integer DEFAULT 1000)
RETURNS integer
LANGUAGE plpgsql
SET lock_timeout = '5s'
SET statement_timeout = '2min'
AS $$
DECLARE
  updated_count integer;
BEGIN
  IF p_batch_size < 1 THEN
    RAISE EXCEPTION 'p_batch_size must be greater than zero';
  END IF;

  WITH candidate_chunks AS (
    SELECT "id"
    FROM "DocumentChunk"
    WHERE "embedding" IS NOT NULL
      AND "embeddingVector" IS NULL
      AND document_chunk_json_embedding_to_vector("embedding") IS NOT NULL
    ORDER BY "createdAt", "id"
    LIMIT LEAST(p_batch_size, 10000)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE "DocumentChunk" AS dc
  SET "embeddingVector" = document_chunk_json_embedding_to_vector(dc."embedding")
  FROM candidate_chunks
  WHERE dc."id" = candidate_chunks."id";

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$$;
