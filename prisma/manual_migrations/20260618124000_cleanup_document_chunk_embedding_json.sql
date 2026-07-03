ALTER TABLE "DocumentChunk" DROP COLUMN "embeddingJson";

DROP FUNCTION IF EXISTS backfill_document_chunk_embedding_vectors(integer);
DROP FUNCTION IF EXISTS document_chunk_json_embedding_to_vector(jsonb);
