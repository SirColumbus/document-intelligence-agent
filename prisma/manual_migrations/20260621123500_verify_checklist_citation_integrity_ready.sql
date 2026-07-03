-- Production readiness check for hardened checklist citation integrity.
-- Run after 20260621123000_harden_checklist_citation_integrity.
DO $$
DECLARE
  invalid_finding_count bigint;
  invalid_citation_count bigint;
  missing_hash_check_count integer;
  installed_constraint_trigger_count integer;
  installed_populate_trigger_count integer;
BEGIN
  SELECT count(*)
  INTO invalid_finding_count
  FROM "ChecklistFinding" cf
  INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
  WHERE cf."documentId" <> cr."documentId";

  IF invalid_finding_count <> 0 THEN
    RAISE EXCEPTION 'ChecklistFinding still contains % rows whose documentId does not match the run document', invalid_finding_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO invalid_citation_count
  FROM "ChecklistFindingCitation" cfc
  INNER JOIN "ChecklistFinding" cf ON cf.id = cfc."findingId"
  INNER JOIN "ChecklistRun" cr ON cr.id = cf."runId"
  INNER JOIN "DocumentChunk" dc ON dc.id = cfc."chunkId"
  WHERE cfc."documentId" <> cf."documentId"
    OR cfc."documentId" <> cr."documentId"
    OR dc."documentId" <> cr."documentId"
    OR cfc."chunkContentHash" <> checklist_finding_citation_chunk_content_hash(dc.content);

  IF invalid_citation_count <> 0 THEN
    RAISE EXCEPTION 'ChecklistFindingCitation still contains % rows with invalid finding, run, chunk, or hash source proof',
      invalid_citation_count
      USING ERRCODE = '23514';
  END IF;

  IF to_regprocedure('checklist_finding_citation_chunk_content_hash(text)') IS NULL THEN
    RAISE EXCEPTION 'Missing checklist_finding_citation_chunk_content_hash(text)'
      USING ERRCODE = '42883';
  END IF;

  IF to_regprocedure('assert_checklist_finding_source_integrity(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing assert_checklist_finding_source_integrity(text,text)'
      USING ERRCODE = '42883';
  END IF;

  IF to_regprocedure('assert_checklist_finding_citation_source_integrity(text,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Missing assert_checklist_finding_citation_source_integrity(text,text,text,text)'
      USING ERRCODE = '42883';
  END IF;

  SELECT count(*)
  INTO missing_hash_check_count
  FROM information_schema.check_constraints
  WHERE constraint_schema = current_schema()
    AND constraint_name = 'ChecklistFindingCitation_chunkContentHash_sha256_check'
    AND check_clause LIKE '%chunkContentHash%';

  IF missing_hash_check_count <> 1 THEN
    RAISE EXCEPTION 'Expected ChecklistFindingCitation chunkContentHash SHA-256 check constraint, found %',
      missing_hash_check_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO installed_populate_trigger_count
  FROM pg_trigger trigger_metadata
  INNER JOIN pg_class table_metadata ON table_metadata.oid = trigger_metadata.tgrelid
  WHERE trigger_metadata.tgname IN (
      'ChecklistFinding_source_proof_populate',
      'ChecklistFindingCitation_source_proof_populate'
    )
    AND table_metadata.relname IN ('ChecklistFinding', 'ChecklistFindingCitation')
    AND trigger_metadata.tgenabled IN ('O', 'A')
    AND NOT trigger_metadata.tgisinternal;

  IF installed_populate_trigger_count <> 2 THEN
    RAISE EXCEPTION 'Expected 2 enabled checklist source-proof populate triggers, found %',
      installed_populate_trigger_count
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
  INTO installed_constraint_trigger_count
  FROM pg_trigger trigger_metadata
  INNER JOIN pg_class table_metadata ON table_metadata.oid = trigger_metadata.tgrelid
  WHERE trigger_metadata.tgname IN (
      'ChecklistFinding_source_integrity_check',
      'ChecklistFindingCitation_source_integrity_check',
      'ChecklistRun_citation_scope_check',
      'ChecklistFinding_citation_scope_check',
      'DocumentChunk_checklist_citation_scope_check'
    )
    AND table_metadata.relname IN ('ChecklistFinding', 'ChecklistFindingCitation', 'ChecklistRun', 'DocumentChunk')
    AND trigger_metadata.tgconstraint <> 0
    AND trigger_metadata.tgenabled IN ('O', 'A');

  IF installed_constraint_trigger_count <> 5 THEN
    RAISE EXCEPTION 'Expected 5 enabled checklist citation integrity constraint triggers, found %',
      installed_constraint_trigger_count
      USING ERRCODE = '23514';
  END IF;
END;
$$;
