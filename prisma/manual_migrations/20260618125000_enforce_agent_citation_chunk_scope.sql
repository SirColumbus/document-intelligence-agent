-- Manual production migration: this validation intentionally takes SHARE ROW
-- EXCLUSIVE locks across citation, message, conversation, and chunk tables.
-- Apply during a maintenance window or when write traffic to document Q&A is
-- known to be low. The lock timeout is intentionally short so the migration
-- fails fast instead of waiting behind live production writes.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

LOCK TABLE "AgentMessageCitation", "AgentMessage", "AgentConversation", "DocumentChunk" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "AgentMessageCitation" amc
    INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
    INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
    INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
    WHERE amc."chunkId" IS NOT NULL
      AND dc."documentId" <> ac."documentId"
  ) THEN
    RAISE EXCEPTION 'AgentMessageCitation contains citations whose chunks belong to a different document than the message conversation'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION assert_agent_message_citation_chunk_scope(p_message_id text, p_chunk_id text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_chunk_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM 1
  FROM "AgentMessage" am
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  INNER JOIN "DocumentChunk" dc ON dc.id = p_chunk_id
  WHERE am.id = p_message_id
    AND dc."documentId" = ac."documentId"
  FOR SHARE OF am, ac, dc;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'AgentMessageCitation chunkId must belong to the same document as its message conversation'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION validate_agent_message_citation_chunk_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM assert_agent_message_citation_chunk_scope(NEW."messageId", NEW."chunkId");
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_agent_message_citation_message_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."conversationId" IS NOT DISTINCT FROM OLD."conversationId" THEN
    RETURN NEW;
  END IF;

  PERFORM 1
  FROM "AgentConversation" ac
  WHERE ac.id = NEW."conversationId"
  FOR SHARE OF ac;

  PERFORM 1
  FROM "AgentMessageCitation" amc
  WHERE amc."messageId" = NEW.id
  FOR SHARE OF amc;

  PERFORM 1
  FROM "AgentMessageCitation" amc
  INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
  WHERE amc."messageId" = NEW.id
    AND amc."chunkId" IS NOT NULL
  FOR SHARE OF dc;

  PERFORM 1
  FROM "AgentMessageCitation" amc
  INNER JOIN "AgentConversation" ac ON ac.id = NEW."conversationId"
  INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
  WHERE amc."messageId" = NEW.id
    AND amc."chunkId" IS NOT NULL
    AND dc."documentId" <> ac."documentId";

  IF FOUND THEN
    RAISE EXCEPTION 'AgentMessage conversationId change would make an existing citation reference a chunk from another document'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_agent_conversation_citation_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."documentId" IS NOT DISTINCT FROM OLD."documentId" THEN
    RETURN NEW;
  END IF;

  PERFORM 1
  FROM "AgentMessage" am
  WHERE am."conversationId" = NEW.id
  FOR SHARE OF am;

  PERFORM 1
  FROM "AgentMessage" am
  INNER JOIN "AgentMessageCitation" amc ON amc."messageId" = am.id
  WHERE am."conversationId" = NEW.id
  FOR SHARE OF amc;

  PERFORM 1
  FROM "AgentMessage" am
  INNER JOIN "AgentMessageCitation" amc ON amc."messageId" = am.id
  INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
  WHERE am."conversationId" = NEW.id
    AND amc."chunkId" IS NOT NULL
  FOR SHARE OF dc;

  PERFORM 1
  FROM "AgentMessage" am
  INNER JOIN "AgentMessageCitation" amc ON amc."messageId" = am.id
  INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
  WHERE am."conversationId" = NEW.id
    AND amc."chunkId" IS NOT NULL
    AND dc."documentId" <> NEW."documentId";

  IF FOUND THEN
    RAISE EXCEPTION 'AgentConversation documentId change would make an existing citation reference a chunk from another document'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_document_chunk_citation_scope_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."documentId" IS NOT DISTINCT FROM OLD."documentId" THEN
    RETURN NEW;
  END IF;

  PERFORM 1
  FROM "AgentMessageCitation" amc
  INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  WHERE amc."chunkId" = NEW.id
  FOR SHARE OF amc, am, ac;

  PERFORM 1
  FROM "AgentMessageCitation" amc
  INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  WHERE amc."chunkId" = NEW.id
    AND ac."documentId" <> NEW."documentId";

  IF FOUND THEN
    RAISE EXCEPTION 'DocumentChunk documentId change would make an existing citation reference a chunk from another document'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "AgentMessageCitation_chunk_scope_check"
AFTER INSERT OR UPDATE OF "messageId", "chunkId" ON "AgentMessageCitation"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_agent_message_citation_chunk_scope();

CREATE CONSTRAINT TRIGGER "AgentMessage_citation_scope_check"
AFTER UPDATE OF "conversationId" ON "AgentMessage"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_agent_message_citation_message_scope_change();

CREATE CONSTRAINT TRIGGER "AgentConversation_citation_scope_check"
AFTER UPDATE OF "documentId" ON "AgentConversation"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_agent_conversation_citation_scope_change();

CREATE CONSTRAINT TRIGGER "DocumentChunk_citation_scope_check"
AFTER UPDATE OF "documentId" ON "DocumentChunk"
NOT DEFERRABLE
FOR EACH ROW
EXECUTE FUNCTION validate_document_chunk_citation_scope_change();

COMMIT;
