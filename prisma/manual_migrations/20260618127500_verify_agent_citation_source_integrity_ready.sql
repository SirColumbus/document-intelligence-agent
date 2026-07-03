-- Manual production readiness check for hardened citation source integrity.
-- Run after 20260618127000_harden_agent_citation_source_integrity.sql.
DO $$
DECLARE
  orphan_citation_count bigint;
  invalid_source_proof_count bigint;
  missing_required_column_count integer;
  installed_trigger_count integer;
  installed_proof_populate_trigger_count integer;
  cascade_fk_count integer;
BEGIN
  SELECT count(*)
  INTO orphan_citation_count
  FROM "AgentMessageCitation"
  WHERE "chunkId" IS NULL
    OR "documentId" IS NULL
    OR "chunkContentHash" IS NULL;

  IF orphan_citation_count <> 0 THEN
    RAISE EXCEPTION 'AgentMessageCitation still contains % orphan or incomplete citation rows', orphan_citation_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO invalid_source_proof_count
  FROM "AgentMessageCitation" amc
  INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
  INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
  INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
  WHERE amc."documentId" <> ac."documentId"
    OR amc."documentId" <> dc."documentId"
    OR amc."chunkContentHash" <> agent_message_citation_chunk_content_hash(dc.content);

  IF invalid_source_proof_count <> 0 THEN
    RAISE EXCEPTION 'AgentMessageCitation still contains % rows with invalid document or chunk source proof', invalid_source_proof_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO missing_required_column_count
  FROM information_schema.columns
  WHERE table_schema = current_schema()
    AND table_name = 'AgentMessageCitation'
    AND column_name IN ('documentId', 'chunkId', 'chunkContentHash')
    AND is_nullable = 'NO';

  IF missing_required_column_count <> 3 THEN
    RAISE EXCEPTION 'Expected AgentMessageCitation documentId, chunkId, and chunkContentHash to be NOT NULL; found % hardened columns',
      missing_required_column_count
      USING ERRCODE = '23514';
  END IF;

  IF to_regprocedure('agent_message_citation_chunk_content_hash(text)') IS NULL THEN
    RAISE EXCEPTION 'Missing agent_message_citation_chunk_content_hash(text)'
      USING ERRCODE = '42883';
  END IF;

  IF to_regprocedure('assert_agent_message_citation_source_integrity(text,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing assert_agent_message_citation_source_integrity(text,text,text,text)'
      USING ERRCODE = '42883';
  END IF;

  IF to_regprocedure('populate_agent_message_citation_source_proof()') IS NULL THEN
    RAISE EXCEPTION 'Missing populate_agent_message_citation_source_proof()'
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
    RAISE EXCEPTION 'Expected 4 enabled citation integrity constraint triggers, found %', installed_trigger_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO installed_proof_populate_trigger_count
  FROM pg_trigger trigger_metadata
  INNER JOIN pg_class table_metadata ON table_metadata.oid = trigger_metadata.tgrelid
  WHERE trigger_metadata.tgname = 'AgentMessageCitation_source_proof_populate'
    AND table_metadata.relname = 'AgentMessageCitation'
    AND trigger_metadata.tgenabled IN ('O', 'A')
    AND NOT trigger_metadata.tgisinternal;

  IF installed_proof_populate_trigger_count <> 1 THEN
    RAISE EXCEPTION 'Expected enabled AgentMessageCitation_source_proof_populate trigger, found %',
      installed_proof_populate_trigger_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO cascade_fk_count
  FROM information_schema.referential_constraints constraint_metadata
  WHERE constraint_schema = current_schema()
    AND constraint_name IN (
      'AgentMessageCitation_documentId_fkey',
      'AgentMessageCitation_chunkId_fkey'
    )
    AND delete_rule = 'CASCADE'
    AND update_rule = 'CASCADE';

  IF cascade_fk_count <> 2 THEN
    RAISE EXCEPTION 'Expected citation documentId and chunkId foreign keys to cascade on update and delete; found % hardened foreign keys',
      cascade_fk_count
      USING ERRCODE = '23514';
  END IF;
END;
$$;
