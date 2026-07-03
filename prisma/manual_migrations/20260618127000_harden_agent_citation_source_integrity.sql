-- Manual production migration: hardens citation source integrity after the
-- cross-document scope triggers are installed. This migration intentionally
-- fails if orphan citations already exist, because deleting historical citation
-- rows without review would hide an audit gap.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

LOCK TABLE "AgentMessageCitation", "AgentMessage", "AgentConversation", "DocumentChunk", "Document" IN SHARE ROW EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION agent_message_citation_chunk_content_hash(p_content text)
RETURNS text
LANGUAGE sql
STABLE
STRICT
AS $$
  SELECT encode(sha256(convert_to(p_content, 'UTF8')), 'hex');
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "AgentMessageCitation"
    WHERE "chunkId" IS NULL
  ) THEN
    RAISE EXCEPTION 'AgentMessageCitation contains orphan citations with null chunkId. Review and remove or repair these rows before hardening citation source integrity.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "AgentMessageCitation" amc
    INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
    INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
    INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
    WHERE dc."documentId" <> ac."documentId"
  ) THEN
    RAISE EXCEPTION 'AgentMessageCitation contains citations whose chunks belong to a different document than the message conversation'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

ALTER TABLE "AgentMessageCitation" ADD COLUMN IF NOT EXISTS "documentId" text;
ALTER TABLE "AgentMessageCitation" ADD COLUMN IF NOT EXISTS "chunkContentHash" text;

UPDATE "AgentMessageCitation" amc
SET
  "documentId" = ac."documentId",
  "chunkContentHash" = agent_message_citation_chunk_content_hash(dc.content)
FROM "AgentMessage" am
INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
INNER JOIN "DocumentChunk" dc ON TRUE
WHERE am.id = amc."messageId"
  AND dc.id = amc."chunkId";

ALTER TABLE "AgentMessageCitation" ALTER COLUMN "documentId" SET NOT NULL;
ALTER TABLE "AgentMessageCitation" ALTER COLUMN "chunkId" SET NOT NULL;
ALTER TABLE "AgentMessageCitation" ALTER COLUMN "chunkContentHash" SET NOT NULL;

ALTER TABLE "AgentMessageCitation"
  ADD CONSTRAINT "AgentMessageCitation_chunkContentHash_sha256_check"
  CHECK ("chunkContentHash" ~ '^[0-9a-f]{64}$') NOT VALID;

ALTER TABLE "AgentMessageCitation" VALIDATE CONSTRAINT "AgentMessageCitation_chunkContentHash_sha256_check";

ALTER TABLE "AgentMessageCitation" DROP CONSTRAINT IF EXISTS "AgentMessageCitation_chunkId_fkey";

ALTER TABLE "AgentMessageCitation"
  ADD CONSTRAINT "AgentMessageCitation_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "Document"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AgentMessageCitation"
  ADD CONSTRAINT "AgentMessageCitation_chunkId_fkey"
  FOREIGN KEY ("chunkId") REFERENCES "DocumentChunk"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "AgentMessageCitation_documentId_idx" ON "AgentMessageCitation"("documentId");

CREATE OR REPLACE FUNCTION assert_agent_message_citation_source_integrity(
  p_message_id text,
  p_chunk_id text,
  p_document_id text,
  p_chunk_content_hash text
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_message_id IS NULL
    OR p_chunk_id IS NULL
    OR p_document_id IS NULL
    OR p_chunk_content_hash IS NULL THEN
    RAISE EXCEPTION 'AgentMessageCitation must include messageId, documentId, chunkId, and chunkContentHash'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1
  FROM "AgentMessage" am
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  INNER JOIN "DocumentChunk" dc ON dc.id = p_chunk_id
  WHERE am.id = p_message_id
    AND ac."documentId" = p_document_id
    AND dc."documentId" = p_document_id
    AND agent_message_citation_chunk_content_hash(dc.content) = p_chunk_content_hash
  FOR SHARE OF am, ac, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'AgentMessageCitation source proof must match the message conversation document and cited chunk content'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION populate_agent_message_citation_source_proof()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_document_id text;
  resolved_chunk_content_hash text;
BEGIN
  SELECT
    ac."documentId",
    agent_message_citation_chunk_content_hash(dc.content)
  INTO resolved_document_id, resolved_chunk_content_hash
  FROM "AgentMessage" am
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  INNER JOIN "DocumentChunk" dc ON dc.id = NEW."chunkId"
  WHERE am.id = NEW."messageId"
    AND dc."documentId" = ac."documentId"
  FOR SHARE OF am, ac, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'AgentMessageCitation source proof cannot be resolved from the message conversation and cited chunk'
      USING ERRCODE = '23514';
  END IF;

  NEW."documentId" := resolved_document_id;
  NEW."chunkContentHash" := resolved_chunk_content_hash;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_agent_message_citation_chunk_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_agent_message_citation_source_integrity(
    NEW."messageId",
    NEW."chunkId",
    NEW."documentId",
    NEW."chunkContentHash"
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_document_chunk_citation_scope_change()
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
    FROM "AgentMessageCitation" amc
    WHERE amc."chunkId" = NEW.id
    FOR SHARE OF amc
  ) THEN
    RAISE EXCEPTION 'DocumentChunk source fields cannot change while cited. Create a new chunk version or delete dependent citations first.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "AgentMessageCitation_source_proof_populate" ON "AgentMessageCitation";
CREATE TRIGGER "AgentMessageCitation_source_proof_populate"
BEFORE INSERT OR UPDATE OF "messageId", "documentId", "chunkId", "chunkContentHash" ON "AgentMessageCitation"
FOR EACH ROW
EXECUTE FUNCTION populate_agent_message_citation_source_proof();

DROP TRIGGER IF EXISTS "AgentMessageCitation_chunk_scope_check" ON "AgentMessageCitation";
CREATE CONSTRAINT TRIGGER "AgentMessageCitation_chunk_scope_check"
AFTER INSERT OR UPDATE OF "messageId", "documentId", "chunkId", "chunkContentHash" ON "AgentMessageCitation"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_agent_message_citation_chunk_scope();

DROP TRIGGER IF EXISTS "DocumentChunk_citation_scope_check" ON "DocumentChunk";
CREATE CONSTRAINT TRIGGER "DocumentChunk_citation_scope_check"
AFTER UPDATE OF "documentId", content, position, "pageNumber", section ON "DocumentChunk"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_document_chunk_citation_scope_change();

COMMIT;
