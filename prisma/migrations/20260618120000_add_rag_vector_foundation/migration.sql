CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "DocumentChunk" ADD COLUMN "embeddingVector" vector(1024);

CREATE OR REPLACE FUNCTION document_chunk_json_embedding_to_vector(p_embedding jsonb)
RETURNS vector(1024)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  converted_embedding vector(1024);
BEGIN
  IF p_embedding IS NULL
    OR jsonb_typeof(p_embedding) <> 'array'
    OR jsonb_array_length(p_embedding) <> 1024 THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(p_embedding) AS invalid_embedding_value(value)
    WHERE invalid_embedding_value.value !~ '^-?([0-9]+(\.[0-9]+)?|\.[0-9]+)([eE][+-]?[0-9]+)?$'
  ) THEN
    RETURN NULL;
  END IF;

  SELECT ('[' || string_agg(embedding_value.value, ',' ORDER BY embedding_value.ordinal) || ']')::vector(1024)
  INTO converted_embedding
  FROM jsonb_array_elements_text(p_embedding) WITH ORDINALITY AS embedding_value(value, ordinal);

  RETURN converted_embedding;
END;
$$;

CREATE OR REPLACE FUNCTION sync_document_chunk_embedding_vector()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."embedding" IS DISTINCT FROM OLD."embedding" THEN
    NEW."embeddingVector" := document_chunk_json_embedding_to_vector(NEW."embedding");
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "DocumentChunk_embedding_vector_sync"
BEFORE INSERT OR UPDATE OF "embedding" ON "DocumentChunk"
FOR EACH ROW
EXECUTE FUNCTION sync_document_chunk_embedding_vector();

CREATE TABLE "AgentMessageCitation" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "chunkId" TEXT,
    "citationIndex" INTEGER NOT NULL,
    "quotedText" TEXT NOT NULL,
    "pageNumber" INTEGER,
    "section" TEXT,
    "chunkPosition" INTEGER NOT NULL,
    "relevanceScore" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentMessageCitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentMessageCitation_messageId_citationIndex_key" ON "AgentMessageCitation"("messageId", "citationIndex");
CREATE INDEX "AgentMessageCitation_chunkId_idx" ON "AgentMessageCitation"("chunkId");

ALTER TABLE "AgentMessageCitation" ADD CONSTRAINT "AgentMessageCitation_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AgentMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentMessageCitation" ADD CONSTRAINT "AgentMessageCitation_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "DocumentChunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;
