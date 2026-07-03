SET lock_timeout = '5s';
SET statement_timeout = '30min';

CREATE INDEX CONCURRENTLY IF NOT EXISTS "DocumentChunk_embedding_backfill_candidates_idx"
ON "DocumentChunk" ("createdAt", "id")
WHERE "embedding" IS NOT NULL
  AND "embeddingVector" IS NULL;
