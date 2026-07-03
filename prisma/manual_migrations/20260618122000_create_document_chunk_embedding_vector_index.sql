CREATE INDEX CONCURRENTLY IF NOT EXISTS "DocumentChunk_embeddingVector_hnsw_idx"
ON "DocumentChunk" USING hnsw ("embeddingVector" vector_cosine_ops)
WHERE "embeddingVector" IS NOT NULL;

