# Production RAG vector migration runbook

Prisma deploy migrations do not fully enable vector search. The HNSW index uses
`CREATE INDEX CONCURRENTLY`, and the search cutover is intentionally staged under
`prisma/manual_migrations`, so every production environment must run this
runbook after `npx prisma migrate deploy`.

`prisma/schema.prisma` is the post-cutover application contract. It models
`DocumentChunk.embedding` as `Unsupported("vector(1024)")` and does not include
the temporary staging column `embeddingVector`. This is intentional: Prisma
Client must not write JSON embeddings after cutover, and vector reads/writes must
go through scoped SQL functions or raw SQL helpers that enforce ownership and
document scope.

Do not generate a new automatic Prisma migration from this schema to perform the
column rename. The rename from JSON storage to vector storage is the manual
cutover in this runbook, because it depends on production backfill state,
concurrent index creation, write quiescence, and readiness verification.

## Production vector(1536) drift repair

Some production environments may already have `DocumentChunk.embedding` as
`vector(1536)` from an older embedding model. Do not attempt to convert those stored vectors to 1024 dimensions. They are not compatible with the configured
Voyage `voyage-4-lite` output and must be replaced by fresh embeddings.

Before enabling Q&A in that state:

1. Keep `VOYAGE_EMBEDDING_MODEL=voyage-4-lite` and
   `VOYAGE_EMBEDDING_DIMENSIONS=1024`.
2. Pause production document ingestion and Q&A traffic.
3. Apply the explicit repair migration. It renames the old vector column to
   `embedding1536`, creates a fresh `DocumentChunk.embedding vector(1024)`, and
   recreates the scoped search function against the 1024-dimensional column.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618128000_repair_document_chunk_embedding_1536_to_1024.sql
   ```

4. Re-embed existing document chunks with Voyage. Existing rows must receive new
   1024-dimensional embeddings in `DocumentChunk.embedding`; the old
   `embedding1536` values are rollback/audit data only.
5. Build or rebuild the HNSW index after re-embedding.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618122000_create_document_chunk_embedding_vector_index.sql
   ```

6. Run the readiness check below. It fails if any chunk is still missing a
   1024-dimensional embedding. Only enable production Q&A after it passes.
7. After the rollback/audit window closes, remove the legacy 1536-dimensional
   column before running final drift checks against the checked-in schema.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618128500_cleanup_document_chunk_embedding_1536.sql
   ```

## Required order

1. Apply automatic Prisma migrations.

   ```sh
   npx prisma migrate deploy
   ```

2. Build the concurrent backfill-candidate index outside an explicit
   transaction. The index intentionally uses only cheap `NULL` predicates; JSON
   embedding validation stays in the batched backfill function so index creation
   does not parse every embedding vector during its table scan.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618120500_create_document_chunk_embedding_backfill_index.sql
   ```

3. Backfill vector storage in repeatable batches until the query returns `0`.
   Each function call applies `lock_timeout = '5s'` and
   `statement_timeout = '2min'`; reduce the batch size if production data cannot
   complete a batch inside that bound.

   ```sql
   SELECT backfill_document_chunk_embedding_vectors(1000);
   ```

   If the function returns `0` while non-null JSON embeddings remain unconverted,
   treat those rows as invalid legacy embeddings and repair or re-embed them
   before cutover:

   ```sql
   SELECT count(*) AS invalid_embedding_count
   FROM "DocumentChunk"
   WHERE "embedding" IS NOT NULL
     AND "embeddingVector" IS NULL
     AND document_chunk_json_embedding_to_vector("embedding") IS NULL;
   ```

4. Build the HNSW index outside an explicit transaction.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618122000_create_document_chunk_embedding_vector_index.sql
   ```

5. Cut over from JSON embeddings to pgvector embeddings and create the scoped
   search function. This migration takes an explicit `DocumentChunk` table lock
   inside one transaction so no chunk writes can race between the final backfill
   check, trigger removal, and column rename. It sets `lock_timeout = '5s'` and
   `statement_timeout = '15min'`, so it fails fast if traffic is still holding
   conflicting locks. Run it during a maintenance window or with document
   ingestion paused.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618123000_cutover_document_chunk_embedding_vector.sql
   ```

   After this step, the production database shape must match the checked-in
   Prisma schema: `DocumentChunk.embedding vector(1024)` is the only embedding
   storage column. The former JSON column is temporarily retained as
   `embeddingJson` only for rollback until step 7.

6. Verify vector-search readiness. This check must pass before treating the
   environment as migrated for RAG Q&A.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618126000_verify_document_chunk_vector_search_ready.sql
   ```

7. During a maintenance window or low write traffic, enforce citation/chunk
   ownership at the database layer by following the dedicated citation
   integrity runbook.

   The post-cutover drift snapshot includes hardened citation integrity, so run
   this before the post-cutover drift check.

   See `docs/production-citation-integrity-runbook.md`.

8. Verify the transitional post-cutover database state against the dedicated
   drift snapshot. The snapshot includes the rollback-only JSON column
   `DocumentChunk.embeddingJson` and the hardened citation integrity columns and
   constraints; it is for drift detection only, not application Prisma Client
   generation.

   ```sh
   npm run prisma:drift:post-cutover
   ```

   Generate application Prisma Client from `prisma/schema.prisma`. That schema
   is intentionally the durable application contract and excludes both the
   staging `embeddingVector` column and the rollback-only `embeddingJson` column.
   Extra rollback columns may exist in the database during this window, but app
   code must not depend on them.

9. After the application release no longer needs rollback to JSON embeddings,
   remove the old JSON column and conversion helpers.

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/manual_migrations/20260618124000_cleanup_document_chunk_embedding_json.sql
   ```

10. Verify the cleanup database state once the cleanup migration has completed,
   then regenerate Prisma Client from the normal application schema if the
   release process requires explicit generation.

   ```sh
   npm run prisma:drift:post-cleanup
   npm run prisma:generate
   ```

   `prisma/schema.post-cleanup.prisma` should stay aligned with
   `prisma/schema.prisma`; it exists so operators can diff production against the
   final database shape without depending on the automatic Prisma migration
   history.

## Status check

`prisma/manual_migrations/20260618126000_verify_document_chunk_vector_search_ready.sql`
is the production status check. It fails when an environment has only run Prisma
deploy migrations, or when any of the required manual vector-search artifacts are
missing:

- final `DocumentChunk.embedding vector(1024)` storage
- alignment with the checked-in Prisma schema's post-cutover vector contract
- `match_document_chunks(text,text,vector,integer,double precision)`
- valid HNSW `DocumentChunk_embedding_hnsw_idx` index on the vector column
- no `DocumentChunk` rows with missing 1024-dimensional replacement embeddings

Do not mark a production deploy complete for RAG Q&A until this status check
passes.
