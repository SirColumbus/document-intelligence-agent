# Production Citation Integrity Runbook

This runbook applies the database guardrails that prevent an agent answer from
citing a chunk from a different document than the active conversation and then
harden citations so they cannot survive as nullable/orphan historical records.
The migrations are intentionally manual because they take write-blocking locks
on the Q&A citation path while they validate existing rows, install constraint
triggers, and backfill source proof.

## Operator Summary

- Risk: writes to `AgentMessageCitation`, `AgentMessage`, `AgentConversation`,
  and `DocumentChunk` can wait while the migration holds locks.
- Mitigation: run during a maintenance window or a period of near-zero document
  Q&A writes.
- Safety behavior: the migration uses `lock_timeout = '5s'`, so it fails fast if
  the database is too busy instead of silently waiting behind production writes.
- Success signal: the verification SQL finishes without raising an exception.
- Citation policy: every citation must retain a non-null `documentId`, `chunkId`,
  and chunk content hash. Deleting a cited chunk cascades the dependent citation
  rows instead of leaving unverifiable history behind.
- Rollback need: no application rollback is required if the migration fails
  before taking locks; rerun during a quieter window.

## Prerequisites

1. Confirm the automatic Prisma migrations for RAG foundation have already run.

   ```sh
   npx prisma migrate deploy
   ```

2. Confirm the operator has a current database backup or provider point-in-time
   restore available.

3. Confirm the app release that writes citations has already shipped, so the
   trigger protects the current citation schema.

4. Pick a maintenance window. Treat this as a write pause for document Q&A, not
   a full app outage.

5. Notify support or whoever monitors production that document Q&A writes may
   briefly fail or wait during the window.

## Preflight Checks

Run these before the maintenance window starts.

1. Check whether invalid citations already exist.

   ```sql
   SELECT count(*) AS invalid_citations
   FROM "AgentMessageCitation" amc
   INNER JOIN "AgentMessage" am ON am.id = amc."messageId"
   INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"
   INNER JOIN "DocumentChunk" dc ON dc.id = amc."chunkId"
   WHERE amc."chunkId" IS NOT NULL
     AND dc."documentId" <> ac."documentId";
   ```

   Expected result: `0`. If this returns anything else, stop and investigate the
   bad rows before running the migration.

2. Check whether orphan citations already exist.

   ```sql
   SELECT count(*) AS orphan_citations
   FROM "AgentMessageCitation"
   WHERE "chunkId" IS NULL;
   ```

   Expected result: `0`. If this returns anything else, stop and decide whether
   to delete, repair, or archive those rows before hardening source integrity.
   The hardening migration intentionally refuses to continue when orphan rows
   exist.

3. Check active write traffic on the affected tables.

   ```sql
   SELECT relation::regclass AS table_name, mode, granted, count(*) AS lock_count
   FROM pg_locks
   WHERE relation IN (
     '"AgentMessageCitation"'::regclass,
     '"AgentMessage"'::regclass,
     '"AgentConversation"'::regclass,
     '"DocumentChunk"'::regclass
   )
   GROUP BY relation, mode, granted
   ORDER BY table_name, mode, granted;
   ```

   Expected result: no sustained ungranted locks and no active write-heavy
   maintenance on these tables.

4. Optional timing rehearsal: run the same SQL against staging with a
   production-like data volume and record the duration.

## Execution

Run the migration with `ON_ERROR_STOP=1` so the command exits immediately on any
database error.

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618125000_enforce_agent_citation_chunk_scope.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618127000_harden_agent_citation_source_integrity.sql
```

If this fails with a lock timeout, do not retry repeatedly during the same busy
period. Pause and reschedule to a quieter window.

## Monitoring During Execution

In a separate session, watch locks on the affected tables.

```sql
SELECT now() AS checked_at,
       relation::regclass AS table_name,
       mode,
       granted,
       count(*) AS lock_count
FROM pg_locks
WHERE relation IN (
  '"AgentMessageCitation"'::regclass,
  '"AgentMessage"'::regclass,
  '"AgentConversation"'::regclass,
  '"DocumentChunk"'::regclass
)
GROUP BY relation, mode, granted
ORDER BY table_name, mode, granted;
```

Abort only if the migration is causing unacceptable production impact and the
database team agrees. Prefer letting the built-in timeout fail the migration
cleanly.

## Postflight Verification

Run the readiness check.

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618125500_verify_agent_citation_chunk_scope_ready.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618127500_verify_agent_citation_source_integrity_ready.sql
```

Then confirm all four triggers are enabled and the hardened citation foreign keys
cascade.

```sql
SELECT trigger_metadata.tgname AS trigger_name,
       table_metadata.relname AS table_name,
       trigger_metadata.tgenabled AS enabled
FROM pg_trigger trigger_metadata
INNER JOIN pg_class table_metadata ON table_metadata.oid = trigger_metadata.tgrelid
WHERE trigger_metadata.tgname IN (
  'AgentMessageCitation_chunk_scope_check',
  'AgentMessage_citation_scope_check',
  'AgentConversation_citation_scope_check',
  'DocumentChunk_citation_scope_check'
)
ORDER BY table_name, trigger_name;
```

Expected result: four rows, all enabled as `O` or `A`.

```sql
SELECT trigger_metadata.tgname AS trigger_name,
       table_metadata.relname AS table_name,
       trigger_metadata.tgenabled AS enabled
FROM pg_trigger trigger_metadata
INNER JOIN pg_class table_metadata ON table_metadata.oid = trigger_metadata.tgrelid
WHERE trigger_metadata.tgname = 'AgentMessageCitation_source_proof_populate'
  AND table_metadata.relname = 'AgentMessageCitation'
  AND NOT trigger_metadata.tgisinternal;
```

Expected result: one enabled row. This trigger overwrites citation `documentId`
and `chunkContentHash` from the authoritative message/chunk rows before the
constraint trigger validates them.

```sql
SELECT constraint_name, delete_rule, update_rule
FROM information_schema.referential_constraints
WHERE constraint_schema = current_schema()
  AND constraint_name IN (
    'AgentMessageCitation_documentId_fkey',
    'AgentMessageCitation_chunkId_fkey'
  )
ORDER BY constraint_name;
```

Expected result: two rows with `CASCADE` for both delete and update rules.

## Rollback Guidance

Use rollback only when the migration succeeded but the trigger behavior must be
removed to restore service. Capture the database error first, then run this in a
controlled maintenance window:

```sql
BEGIN;

DROP TRIGGER IF EXISTS "AgentMessageCitation_chunk_scope_check" ON "AgentMessageCitation";
DROP TRIGGER IF EXISTS "AgentMessageCitation_source_proof_populate" ON "AgentMessageCitation";
DROP TRIGGER IF EXISTS "AgentMessage_citation_scope_check" ON "AgentMessage";
DROP TRIGGER IF EXISTS "AgentConversation_citation_scope_check" ON "AgentConversation";
DROP TRIGGER IF EXISTS "DocumentChunk_citation_scope_check" ON "DocumentChunk";

ALTER TABLE "AgentMessageCitation" DROP CONSTRAINT IF EXISTS "AgentMessageCitation_chunkContentHash_sha256_check";
ALTER TABLE "AgentMessageCitation" DROP CONSTRAINT IF EXISTS "AgentMessageCitation_documentId_fkey";
ALTER TABLE "AgentMessageCitation" DROP CONSTRAINT IF EXISTS "AgentMessageCitation_chunkId_fkey";
ALTER TABLE "AgentMessageCitation" ADD CONSTRAINT "AgentMessageCitation_chunkId_fkey"
  FOREIGN KEY ("chunkId") REFERENCES "DocumentChunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP FUNCTION IF EXISTS validate_agent_message_citation_chunk_scope();
DROP FUNCTION IF EXISTS validate_agent_message_citation_message_scope_change();
DROP FUNCTION IF EXISTS validate_agent_conversation_citation_scope_change();
DROP FUNCTION IF EXISTS validate_document_chunk_citation_scope_change();
DROP FUNCTION IF EXISTS populate_agent_message_citation_source_proof();
DROP FUNCTION IF EXISTS assert_agent_message_citation_source_integrity(text, text, text, text);
DROP FUNCTION IF EXISTS assert_agent_message_citation_chunk_scope(text, text);
DROP FUNCTION IF EXISTS agent_message_citation_chunk_content_hash(text);

ALTER TABLE "AgentMessageCitation" ALTER COLUMN "chunkId" DROP NOT NULL;
ALTER TABLE "AgentMessageCitation" DROP COLUMN IF EXISTS "chunkContentHash";
ALTER TABLE "AgentMessageCitation" DROP COLUMN IF EXISTS "documentId";

COMMIT;
```

After rollback, document Q&A can run, but citation scope is no longer protected
at the database layer and orphan citations are possible again. File a follow-up
before the next production release.

## Completion Criteria

- The migration command completed successfully.
- Both readiness checks completed successfully.
- The trigger query returned four enabled triggers.
- The source-proof populate trigger is enabled.
- Citation `documentId` and `chunkId` foreign keys cascade, and `documentId`,
  `chunkId`, and `chunkContentHash` are all non-null.
- No new document Q&A write errors appeared in application monitoring during the
  maintenance window.
- The release notes include the migration timestamp and operator who ran it.
