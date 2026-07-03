-- Manual production readiness check for citation/chunk scope enforcement.
-- Run after 20260618125000_enforce_agent_citation_chunk_scope.sql.
DO $$
DECLARE
  invalid_citation_count bigint;
  installed_trigger_count integer;
BEGIN
  SELECT count(*)
  INTO invalid_citation_count
  FROM "AgentMessageCitation" amc
  INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
  WHERE amc."chunkId" IS NOT NULL
    AND dc."documentId" <> ac."documentId";

  IF invalid_citation_count <> 0 THEN
    RAISE EXCEPTION 'AgentMessageCitation still contains % citations whose chunks belong to another document', invalid_citation_count
      USING ERRCODE = '23514';
  END IF;

  IF to_regprocedure('assert_agent_message_citation_chunk_scope(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing assert_agent_message_citation_chunk_scope(text,text)'
      USING ERRCODE = '42883';
  END IF;

  SELECT count(*)
  INTO installed_trigger_count
  FROM pg_trigger trigger_metadata
  INNER JOIN pg_class table_metadata ON table_metadata.oid = trigger_metadata.tgrelid
  WHERE trigger_metadata.tgname IN (
      'AgentMessageCitation_chunk_scope_check',
      'AgentMessage_citation_scope_check',
      'AgentConversation_citation_scope_check',
      'DocumentChunk_citation_scope_check'
    )
    AND table_metadata.relname IN (
      'AgentMessageCitation',
      'AgentMessage',
      'AgentConversation',
      'DocumentChunk'
    )
    AND trigger_metadata.tgconstraint <> 0
    AND trigger_metadata.tgenabled IN ('O', 'A');

  IF installed_trigger_count <> 4 THEN
    RAISE EXCEPTION 'Expected 4 enabled citation scope constraint triggers, found %', installed_trigger_count
      USING ERRCODE = '23514';
  END IF;
END;
$$;
