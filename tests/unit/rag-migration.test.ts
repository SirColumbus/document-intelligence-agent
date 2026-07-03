import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import { DATABASE_EMBEDDING_VECTOR_DIMENSIONS } from "@/lib/env";

const prismaSchema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");

const foundationMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260618120000_add_rag_vector_foundation", "migration.sql"),
  "utf8"
);

const storageCleanupMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260618133000_add_storage_cleanup_tasks", "migration.sql"),
  "utf8"
);

const backfillMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260618121000_backfill_document_chunk_embedding_vectors", "migration.sql"),
  "utf8"
);

const backfillIndexMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618120500_create_document_chunk_embedding_backfill_index.sql"),
  "utf8"
);

const indexMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618122000_create_document_chunk_embedding_vector_index.sql"),
  "utf8"
);

const cutoverMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618123000_cutover_document_chunk_embedding_vector.sql"),
  "utf8"
);

const cleanupMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618124000_cleanup_document_chunk_embedding_json.sql"),
  "utf8"
);

const vectorSearchReadinessSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618126000_verify_document_chunk_vector_search_ready.sql"),
  "utf8"
);

const vectorDimensionRepairSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618128000_repair_document_chunk_embedding_1536_to_1024.sql"),
  "utf8"
);

const vectorDimensionRepairCleanupSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618128500_cleanup_document_chunk_embedding_1536.sql"),
  "utf8"
);

const vectorSearchRunbook = readFileSync(join(process.cwd(), "docs", "production-rag-vector-runbook.md"), "utf8");
const packageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const activePrismaSchema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
const postCutoverPrismaSchema = readFileSync(join(process.cwd(), "prisma", "schema.post-cutover.prisma"), "utf8");
const postCleanupPrismaSchema = readFileSync(join(process.cwd(), "prisma", "schema.post-cleanup.prisma"), "utf8");

const automaticMigrationNames = readdirSync(join(process.cwd(), "prisma", "migrations")).filter((migrationName) =>
  existsSync(join(process.cwd(), "prisma", "migrations", migrationName, "migration.sql"))
);

const citationScopeMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618125000_enforce_agent_citation_chunk_scope.sql"),
  "utf8"
);

const expectSqlToContainInOrder = (sql: string, orderedFragments: string[]) => {
  let previousFragmentIndex = -1;

  for (const fragment of orderedFragments) {
    const fragmentIndex = sql.indexOf(fragment);

    expect(fragmentIndex).toBeGreaterThan(previousFragmentIndex);
    previousFragmentIndex = fragmentIndex;
  }
};

const citationScopeReadinessSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618125500_verify_agent_citation_chunk_scope_ready.sql"),
  "utf8"
);

const citationSourceIntegrityMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618127000_harden_agent_citation_source_integrity.sql"),
  "utf8"
);

const citationSourceIntegrityReadinessSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260618127500_verify_agent_citation_source_integrity_ready.sql"),
  "utf8"
);

const checklistCitationIntegrityMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260621123000_harden_checklist_citation_integrity", "migration.sql"),
  "utf8"
);

const checklistCitationIntegrityReadinessSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260621123500_verify_checklist_citation_integrity_ready.sql"),
  "utf8"
);

const citationIntegrityRunbook = readFileSync(join(process.cwd(), "docs", "production-citation-integrity-runbook.md"), "utf8");
const checklistCitationIntegrityChangeControl = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-06-21-checklist-citation-integrity.md"),
  "utf8"
);
const checklistFindingExecutionStatusMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260622143000_add_checklist_finding_execution_status", "migration.sql"),
  "utf8"
);
const checklistFindingExecutionStatusChangeControl = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-06-22-checklist-finding-execution-status.md"),
  "utf8"
);
const projectChecklistRunMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260629130000_add_project_checklist_runs", "migration.sql"),
  "utf8"
);
const projectMatrixCellMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260629140000_add_project_matrix_cells", "migration.sql"),
  "utf8"
);
const projectMatrixCellEvidenceMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260629150000_add_project_matrix_cell_evidence", "migration.sql"),
  "utf8"
);
const projectChecklistRunMembershipHardeningMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260630120000_harden_project_checklist_run_membership_scope", "migration.sql"),
  "utf8"
);
const workflowTraceScopeHardeningMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260630190000_harden_workflow_trace_event_scope", "migration.sql"),
  "utf8"
);
const projectRunSnapshotRetentionMigrationSql = readFileSync(
  join(process.cwd(), "prisma", "migrations", "20260630193000_preserve_project_run_snapshot_memberships", "migration.sql"),
  "utf8"
);
const projectRunSnapshotRetentionChangeControl = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-06-30-project-run-snapshot-retention.md"),
  "utf8"
);
const projectScopedRetrievalSql = readFileSync(
  join(process.cwd(), "prisma", "manual_migrations", "20260630200000_harden_project_scoped_retrieval.sql"),
  "utf8"
);
const projectScopedRetrievalChangeControl = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-06-30-project-scoped-retrieval-boundary.md"),
  "utf8"
);

test("enables pgvector and stores document chunk embeddings as vectors", () => {
  expect(foundationMigrationSql).toContain("CREATE EXTENSION IF NOT EXISTS vector");
  expect(foundationMigrationSql).toContain(
    `ALTER TABLE "DocumentChunk" ADD COLUMN "embeddingVector" vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`
  );
  expect(cutoverMigrationSql).toContain('ALTER TABLE "DocumentChunk" RENAME COLUMN "embeddingVector" TO "embedding"');
});

test("stores document delete cleanup intent outside the deleted document row", () => {
  expect(prismaSchema).toContain("model StorageCleanupTask");
  expect(prismaSchema).toContain("enum StorageCleanupStatus");
  expect(prismaSchema).toContain("documentId  String");
  expect(prismaSchema).not.toContain("storageCleanupTasks StorageCleanupTask[]");
  expect(storageCleanupMigrationSql).toContain('CREATE TABLE "StorageCleanupTask"');
  expect(storageCleanupMigrationSql).toContain('"documentId" TEXT NOT NULL');
  expect(storageCleanupMigrationSql).not.toContain("FOREIGN KEY");
});

test("keeps Prisma schema aligned to the post-cutover vector storage contract", () => {
  expect(prismaSchema).toMatch(new RegExp(`embedding\\s+Unsupported\\("vector\\(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}\\)"\\)\\?`));
  expect(prismaSchema).not.toMatch(/\bembedding\s+Json\?/);
  expect(prismaSchema).not.toContain("embeddingVector");

  expectSqlToContainInOrder(cutoverMigrationSql, [
    'ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embeddingJson"',
    'ALTER TABLE "DocumentChunk" RENAME COLUMN "embeddingVector" TO "embedding"',
  ]);
  expect(cleanupMigrationSql).toContain('ALTER TABLE "DocumentChunk" DROP COLUMN "embeddingJson"');
  expect(vectorSearchReadinessSql).toContain(`expected "DocumentChunk"."embedding" to be vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`);
  expect(vectorSearchReadinessSql).toContain('attribute.attname = \'embeddingVector\'');
});

test("treats embedding dimensions as a database schema contract", () => {
  expect(DATABASE_EMBEDDING_VECTOR_DIMENSIONS).toBe(1024);
  expect(prismaSchema).toContain(`Unsupported("vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})")`);
  expect(foundationMigrationSql).toContain(`RETURNS vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`);
  expect(foundationMigrationSql).toContain(`converted_embedding vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`);
  expect(foundationMigrationSql).toContain(`jsonb_array_length(p_embedding) <> ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}`);
  expect(foundationMigrationSql).toContain(`]')::vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`);
  expect(cutoverMigrationSql).toContain(`p_query_embedding vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`);
});

test("keeps vector search scoped to the authenticated document owner and document", () => {
  expect(cutoverMigrationSql).toContain("CREATE OR REPLACE FUNCTION match_document_chunks");
  expect(cutoverMigrationSql).toContain("p_user_id text");
  expect(cutoverMigrationSql).toContain("p_document_id text");
  expect(cutoverMigrationSql).toContain('INNER JOIN "Document" d ON d.id = dc."documentId"');
  expect(cutoverMigrationSql).toContain('dc."documentId" = p_document_id');
  expect(cutoverMigrationSql).toContain('d."userId" = p_user_id');
});

test("keeps project vector search scoped to owned current project memberships", () => {
  expect(projectScopedRetrievalSql).toContain("CREATE OR REPLACE FUNCTION match_project_document_chunks");
  expect(projectScopedRetrievalSql).toContain("p_user_id text");
  expect(projectScopedRetrievalSql).toContain("p_project_id text");
  expect(projectScopedRetrievalSql).toContain("p_document_id text DEFAULT NULL");
  expectSqlToContainInOrder(projectScopedRetrievalSql, [
    'FROM "ProjectDocument" pd',
    'INNER JOIN "Project" p',
    'AND p."userId" = p_user_id',
    'AND p."archivedAt" IS NULL',
    'INNER JOIN "Document" d',
    'AND d."userId" = p_user_id',
    'AND d."archivedAt" IS NULL',
    'INNER JOIN "DocumentChunk" dc',
    'ON dc."documentId" = d.id',
    'WHERE pd."userId" = p_user_id',
    'AND pd."projectId" = p_project_id',
    'AND (p_document_id IS NULL OR pd."documentId" = p_document_id)'
  ]);
  expect(projectScopedRetrievalSql).toContain('pd.id AS "projectDocumentId"');
  expect(projectScopedRetrievalChangeControl).toContain("Approval status:");
  expect(projectScopedRetrievalChangeControl).toContain("match_project_document_chunks");
  expect(projectScopedRetrievalChangeControl).toContain("Forged project ids and forged document ids fail");
});

test("keeps production backfill and cutover work staged instead of bulk updating in the foundation migration", () => {
  expect(foundationMigrationSql).not.toMatch(/\bUPDATE\s+"DocumentChunk"/i);
  expect(foundationMigrationSql).not.toContain('DROP COLUMN "embedding"');
  expect(backfillMigrationSql).toContain("CREATE OR REPLACE FUNCTION backfill_document_chunk_embedding_vectors");
  expect(backfillMigrationSql).toContain("SET lock_timeout = '5s'");
  expect(backfillMigrationSql).toContain("SET statement_timeout = '2min'");
  expect(backfillMigrationSql).toContain("FOR UPDATE SKIP LOCKED");
  expect(backfillIndexMigrationSql).toContain("CREATE INDEX CONCURRENTLY IF NOT EXISTS");
  expect(backfillIndexMigrationSql).toContain('"DocumentChunk_embedding_backfill_candidates_idx"');
  expect(backfillIndexMigrationSql).toContain("SET lock_timeout = '5s'");
  expect(backfillIndexMigrationSql).toContain("SET statement_timeout = '30min'");
  expect(backfillIndexMigrationSql).toContain('WHERE "embedding" IS NOT NULL');
  expect(backfillIndexMigrationSql).toContain('AND "embeddingVector" IS NULL');
  expect(backfillIndexMigrationSql).not.toContain('document_chunk_json_embedding_to_vector("embedding") IS NOT NULL');
  expect(backfillMigrationSql).toContain('document_chunk_json_embedding_to_vector("embedding") IS NOT NULL');
  expect(cutoverMigrationSql).toContain("BEGIN;");
  expect(cutoverMigrationSql).toContain("SET LOCAL lock_timeout = '5s'");
  expect(cutoverMigrationSql).toContain("SET LOCAL statement_timeout = '15min'");
  expect(cutoverMigrationSql).toContain('LOCK TABLE "DocumentChunk" IN ACCESS EXCLUSIVE MODE');
  expect(cutoverMigrationSql).toContain("cannot be converted to vector(1024)");
  expect(cutoverMigrationSql).toContain('DROP INDEX IF EXISTS "DocumentChunk_embedding_backfill_candidates_idx"');
  expect(cutoverMigrationSql).not.toContain("DROP INDEX CONCURRENTLY");
  expectSqlToContainInOrder(cutoverMigrationSql, [
    "BEGIN;",
    "SET LOCAL lock_timeout = '5s'",
    "SET LOCAL statement_timeout = '15min'",
    'LOCK TABLE "DocumentChunk" IN ACCESS EXCLUSIVE MODE',
    "IF EXISTS",
    'DROP INDEX IF EXISTS "DocumentChunk_embedding_backfill_candidates_idx"',
    'DROP TRIGGER IF EXISTS "DocumentChunk_embedding_vector_sync"',
    'ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embeddingJson"',
    "CREATE OR REPLACE FUNCTION match_document_chunks",
    "COMMIT;",
  ]);
  expect(cutoverMigrationSql).toMatch(/COMMIT;\s*$/);
  expect(cutoverMigrationSql).toContain("backfill is incomplete");
  expect(cutoverMigrationSql).toContain('ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embeddingJson"');
  expect(cleanupMigrationSql).toContain('ALTER TABLE "DocumentChunk" DROP COLUMN "embeddingJson"');
});

test("builds the pgvector search index concurrently after backfill and before cutover", () => {
  expect(indexMigrationSql).toContain("CREATE INDEX CONCURRENTLY IF NOT EXISTS");
  expect(indexMigrationSql).toContain('"DocumentChunk_embeddingVector_hnsw_idx"');
  expect(cutoverMigrationSql).toContain('ALTER INDEX IF EXISTS "DocumentChunk_embeddingVector_hnsw_idx" RENAME TO "DocumentChunk_embedding_hnsw_idx"');
});

test("keeps post-backfill index, cutover, and cleanup out of automatic Prisma deploy migrations", () => {
  expect(automaticMigrationNames).not.toContain("20260618120500_create_document_chunk_embedding_backfill_index");
  expect(automaticMigrationNames).not.toContain("20260618122000_create_document_chunk_embedding_vector_index");
  expect(automaticMigrationNames).not.toContain("20260618123000_cutover_document_chunk_embedding_vector");
  expect(automaticMigrationNames).not.toContain("20260618124000_cleanup_document_chunk_embedding_json");
  expect(backfillIndexMigrationSql).toContain("CREATE INDEX CONCURRENTLY");
  expect(indexMigrationSql).toContain("CREATE INDEX CONCURRENTLY");
  expect(cutoverMigrationSql).toContain('ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embeddingJson"');
  expect(cleanupMigrationSql).toContain('ALTER TABLE "DocumentChunk" DROP COLUMN "embeddingJson"');
});

test("documents and verifies the manual vector-search production readiness gate", () => {
  expect(automaticMigrationNames).not.toContain("20260618126000_verify_document_chunk_vector_search_ready");
  expect(vectorSearchReadinessSql).toContain("Manual production readiness check");
  expect(vectorSearchReadinessSql).toContain("only run `prisma migrate deploy`");
  expect(vectorSearchReadinessSql).toContain(`'vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})'`);
  expect(vectorSearchReadinessSql).toContain(
    "match_document_chunks(text,text,vector,integer,double precision)"
  );
  expect(vectorSearchReadinessSql).toContain("DocumentChunk_embedding_hnsw_idx");
  expect(vectorSearchReadinessSql).toContain("access_method.amname = 'hnsw'");
  expect(vectorSearchReadinessSql).toContain("index_metadata.indisready");
  expect(vectorSearchReadinessSql).toContain("index_metadata.indisvalid");
  expect(vectorSearchReadinessSql).toContain("vector_cosine_ops");
  expect(vectorSearchReadinessSql).toContain("embedding IS NULL");
  expect(vectorSearchReadinessSql).toContain("RAG vector re-embedding is incomplete");
  expect(vectorSearchReadinessSql).toContain("RAISE EXCEPTION");

  expect(vectorSearchRunbook).toContain("npx prisma migrate deploy");
  expect(vectorSearchRunbook).toContain("Production vector(1536) drift repair");
  expect(vectorSearchRunbook).toContain("`prisma/schema.prisma` is the post-cutover application contract");
  expect(vectorSearchRunbook).toContain('DocumentChunk.embedding` as `Unsupported("vector(1024)")');
  expect(vectorSearchRunbook).toContain("Do not generate a new automatic Prisma migration from this schema");
  expect(vectorSearchRunbook).toContain("20260618128000_repair_document_chunk_embedding_1536_to_1024.sql");
  expect(vectorSearchRunbook).toContain("20260618128500_cleanup_document_chunk_embedding_1536.sql");
  expect(vectorSearchRunbook).toContain("Do not attempt to convert those stored vectors to 1024 dimensions");
  expect(vectorSearchRunbook).toContain("Re-embed existing document chunks with Voyage");
  expect(vectorSearchRunbook).toContain("CREATE INDEX CONCURRENTLY");
  expect(vectorSearchRunbook).toContain("20260618120500_create_document_chunk_embedding_backfill_index.sql");
  expect(vectorSearchRunbook).toContain("20260618122000_create_document_chunk_embedding_vector_index.sql");
  expect(vectorSearchRunbook).toContain("20260618123000_cutover_document_chunk_embedding_vector.sql");
  expect(vectorSearchRunbook).toContain("no chunk writes can race between the final backfill");
  expect(vectorSearchRunbook).toContain("the production database shape must match the checked-in");
  expect(vectorSearchRunbook).toContain("npm run prisma:drift:post-cutover");
  expect(vectorSearchRunbook).toContain("Generate application Prisma Client from `prisma/schema.prisma`");
  expect(vectorSearchRunbook).toContain("npm run prisma:drift:post-cleanup");
  expect(vectorSearchRunbook).toContain("npm run prisma:generate");
  expect(vectorSearchRunbook).toContain("20260618126000_verify_document_chunk_vector_search_ready.sql");
  expect(vectorSearchRunbook).toContain("The post-cutover drift snapshot includes hardened citation integrity");
  expectSqlToContainInOrder(vectorSearchRunbook, [
    "20260618126000_verify_document_chunk_vector_search_ready.sql",
    "docs/production-citation-integrity-runbook.md",
    "npm run prisma:drift:post-cutover",
  ]);
  expect(vectorSearchRunbook).toContain("Do not mark a production deploy complete for RAG Q&A until this status check");
  expect(vectorSearchRunbook).toContain("passes.");
});

test("provides a manual repair for production vector(1536) dimension drift", () => {
  expect(automaticMigrationNames).not.toContain("20260618128000_repair_document_chunk_embedding_1536_to_1024");
  expect(automaticMigrationNames).not.toContain("20260618128500_cleanup_document_chunk_embedding_1536");
  expect(vectorDimensionRepairSql).toContain("Do not convert legacy 1536-dimensional");
  expect(vectorDimensionRepairSql).toContain("LOCK TABLE \"DocumentChunk\" IN ACCESS EXCLUSIVE MODE");
  expect(vectorDimensionRepairSql).toContain("embedding_column_type = 'vector(1024)'");
  expect(vectorDimensionRepairSql).toContain("embedding_column_type IS DISTINCT FROM 'vector(1536)'");
  expect(vectorDimensionRepairSql).toContain('DROP INDEX IF EXISTS "DocumentChunk_embedding_hnsw_idx"');
  expect(vectorDimensionRepairSql).toContain('ALTER TABLE "DocumentChunk" RENAME COLUMN "embedding" TO "embedding1536"');
  expect(vectorDimensionRepairSql).toContain('ALTER TABLE "DocumentChunk" ADD COLUMN "embedding" vector(1024)');
  expect(vectorDimensionRepairSql).toContain("p_query_embedding vector(1024)");
  expect(vectorDimensionRepairSql).toContain("dc.embedding IS NOT NULL");
  expect(vectorDimensionRepairSql).not.toContain("vector(1536)::vector(1024)");
  expect(vectorDimensionRepairCleanupSql).toContain('ALTER TABLE "DocumentChunk" DROP COLUMN IF EXISTS "embedding1536"');
});

test("keeps Prisma schema and client generation explicit across vector cutover states", () => {
  expect(activePrismaSchema).toMatch(/\bembedding\s+Unsupported\("vector\(1024\)"\)\?/);
  expect(activePrismaSchema).not.toMatch(/\bembedding\s+Json\?/);
  expect(activePrismaSchema).not.toContain("embeddingVector");
  expect(activePrismaSchema).not.toContain("embeddingJson");

  expect(postCutoverPrismaSchema).toContain("embeddingJson Json?");
  expect(postCutoverPrismaSchema).toContain('embedding     Unsupported("vector(1024)")?');
  expect(postCutoverPrismaSchema).not.toContain("embeddingVector");

  expect(postCleanupPrismaSchema).toBe(activePrismaSchema);
  expect(postCleanupPrismaSchema).toMatch(/\bembedding\s+Unsupported\("vector\(1024\)"\)\?/);
  expect(postCleanupPrismaSchema).not.toContain("embeddingJson");
  expect(postCleanupPrismaSchema).not.toContain("embeddingVector");

  expect(packageJson.scripts["prisma:generate"]).toBe("prisma generate");
  expect(packageJson.scripts["prisma:generate:post-cutover"]).toBeUndefined();
  expect(packageJson.scripts["prisma:generate:post-cleanup"]).toBeUndefined();
  expect(packageJson.scripts["prisma:drift:post-cutover"]).toBe(
    'prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.post-cutover.prisma --exit-code'
  );
  expect(packageJson.scripts["prisma:drift:post-cleanup"]).toBe(
    'prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.post-cleanup.prisma --exit-code'
  );

  expect(vectorSearchRunbook).toContain("npm run prisma:drift:post-cutover");
  expect(vectorSearchRunbook).toContain("for drift detection only, not application");
  expect(vectorSearchRunbook).toContain("Generate application Prisma Client from `prisma/schema.prisma`");
  expect(vectorSearchRunbook).toContain("npm run prisma:drift:post-cleanup");
  expect(vectorSearchRunbook).toContain("npm run prisma:generate");
  expect(vectorSearchRunbook).toContain("should stay aligned with");
  expect(vectorSearchRunbook).toContain("`prisma/schema.prisma`");
});

test("keeps write-blocking citation scope enforcement as an explicit manual migration", () => {
  expect(automaticMigrationNames).not.toContain("20260618125000_enforce_agent_citation_chunk_scope");
  expect(citationScopeMigrationSql).toContain("Manual production migration");
  expect(citationScopeMigrationSql).toContain("maintenance window");
  expect(citationScopeMigrationSql).toContain("write traffic");
  expect(citationScopeMigrationSql).toContain("fails fast");
  expect(citationScopeMigrationSql).toContain("SET LOCAL lock_timeout = '5s'");
  expect(citationScopeMigrationSql).toContain("SET LOCAL statement_timeout = '15min'");
  expect(citationScopeMigrationSql).toMatch(/BEGIN;/);
  expect(citationScopeMigrationSql).toContain('LOCK TABLE "AgentMessageCitation", "AgentMessage", "AgentConversation", "DocumentChunk" IN SHARE ROW EXCLUSIVE MODE');
  expect(citationScopeMigrationSql).toContain("AgentMessageCitation contains citations whose chunks belong to a different document");
  expect(citationScopeMigrationSql).toMatch(/DO \$\$\s+BEGIN/);
  expect(citationScopeMigrationSql).toContain("CREATE OR REPLACE FUNCTION assert_agent_message_citation_chunk_scope");
  expect(citationScopeMigrationSql).toContain('INNER JOIN "AgentConversation" ac ON ac.id = am."conversationId"');
  expect(citationScopeMigrationSql).toContain('INNER JOIN "DocumentChunk" dc ON dc.id = p_chunk_id');
  expect(citationScopeMigrationSql).toContain('AND dc."documentId" = ac."documentId"');
  expect(citationScopeMigrationSql).toContain("FOR SHARE OF am, ac, dc");
  expect(citationScopeMigrationSql).toContain("FOR SHARE OF amc");
  expect(citationScopeMigrationSql).toContain("FOR SHARE OF dc");
  expect(citationScopeMigrationSql).toContain('AFTER INSERT OR UPDATE OF "messageId", "chunkId" ON "AgentMessageCitation"');
  expect(citationScopeMigrationSql).toContain('AFTER UPDATE OF "conversationId" ON "AgentMessage"');
  expect(citationScopeMigrationSql).toContain('AFTER UPDATE OF "documentId" ON "AgentConversation"');
  expect(citationScopeMigrationSql).toContain('AFTER UPDATE OF "documentId" ON "DocumentChunk"');
  expect(citationScopeMigrationSql).toContain("NOT DEFERRABLE");
  expect(citationScopeMigrationSql).not.toContain("DEFERRABLE INITIALLY IMMEDIATE");
  expect(citationScopeMigrationSql).toMatch(/COMMIT;\s*$/);
});

test("documents and verifies the citation integrity production operator checklist", () => {
  expect(automaticMigrationNames).not.toContain("20260618125500_verify_agent_citation_chunk_scope_ready");
  expect(automaticMigrationNames).not.toContain("20260618127000_harden_agent_citation_source_integrity");
  expect(automaticMigrationNames).not.toContain("20260618127500_verify_agent_citation_source_integrity_ready");
  expect(citationScopeReadinessSql).toContain("Manual production readiness check");
  expect(citationScopeReadinessSql).toContain("AgentMessageCitation still contains");
  expect(citationScopeReadinessSql).toContain("assert_agent_message_citation_chunk_scope(text,text)");
  expect(citationScopeReadinessSql).toContain("Expected 4 enabled citation scope constraint triggers");
  expect(citationScopeReadinessSql).toContain("trigger_metadata.tgconstraint <> 0");
  expect(citationScopeReadinessSql).toContain("trigger_metadata.tgenabled IN ('O', 'A')");

  expect(citationSourceIntegrityMigrationSql).toContain("hardens citation source integrity");
  expect(citationSourceIntegrityMigrationSql).toContain('"chunkId" IS NULL');
  expect(citationSourceIntegrityMigrationSql).toContain("orphan citations with null chunkId");
  expect(citationSourceIntegrityMigrationSql).toContain('ALTER TABLE "AgentMessageCitation" ALTER COLUMN "chunkId" SET NOT NULL');
  expect(citationSourceIntegrityMigrationSql).toContain('ALTER TABLE "AgentMessageCitation" ALTER COLUMN "documentId" SET NOT NULL');
  expect(citationSourceIntegrityMigrationSql).toContain('ALTER TABLE "AgentMessageCitation" ALTER COLUMN "chunkContentHash" SET NOT NULL');
  expect(citationSourceIntegrityMigrationSql).toContain("agent_message_citation_chunk_content_hash");
  expect(citationSourceIntegrityMigrationSql).toContain("sha256");
  expect(citationSourceIntegrityMigrationSql).toContain("assert_agent_message_citation_source_integrity");
  expect(citationSourceIntegrityMigrationSql).toContain("populate_agent_message_citation_source_proof");
  expect(citationSourceIntegrityMigrationSql).toContain('CREATE TRIGGER "AgentMessageCitation_source_proof_populate"');
  expect(citationSourceIntegrityMigrationSql).toContain('NEW."documentId" := resolved_document_id');
  expect(citationSourceIntegrityMigrationSql).toContain('NEW."chunkContentHash" := resolved_chunk_content_hash');
  expect(citationSourceIntegrityMigrationSql).toContain("source proof must match");
  expect(citationSourceIntegrityMigrationSql).toContain('ON DELETE CASCADE ON UPDATE CASCADE');
  expect(citationSourceIntegrityMigrationSql).toContain('AFTER INSERT OR UPDATE OF "messageId", "documentId", "chunkId", "chunkContentHash"');
  expect(citationSourceIntegrityMigrationSql).toContain('AFTER UPDATE OF "documentId", content, position, "pageNumber", section ON "DocumentChunk"');
  expect(citationSourceIntegrityMigrationSql).toContain("DocumentChunk source fields cannot change while cited");
  expect(citationSourceIntegrityMigrationSql).not.toContain("ON DELETE SET NULL");

  expect(citationSourceIntegrityReadinessSql).toContain("hardened citation source integrity");
  expect(citationSourceIntegrityReadinessSql).toContain("orphan or incomplete citation rows");
  expect(citationSourceIntegrityReadinessSql).toContain("invalid document or chunk source proof");
  expect(citationSourceIntegrityReadinessSql).toContain("is_nullable = 'NO'");
  expect(citationSourceIntegrityReadinessSql).toContain("assert_agent_message_citation_source_integrity(text,text,text,text)");
  expect(citationSourceIntegrityReadinessSql).toContain("populate_agent_message_citation_source_proof()");
  expect(citationSourceIntegrityReadinessSql).toContain("AgentMessageCitation_source_proof_populate");
  expect(citationSourceIntegrityReadinessSql).toContain("delete_rule = 'CASCADE'");

  expect(citationIntegrityRunbook).toContain("Production Citation Integrity Runbook");
  expect(citationIntegrityRunbook).toContain("Operator Summary");
  expect(citationIntegrityRunbook).toContain("Prerequisites");
  expect(citationIntegrityRunbook).toContain("Preflight Checks");
  expect(citationIntegrityRunbook).toContain("Execution");
  expect(citationIntegrityRunbook).toContain("Monitoring During Execution");
  expect(citationIntegrityRunbook).toContain("Postflight Verification");
  expect(citationIntegrityRunbook).toContain("Rollback Guidance");
  expect(citationIntegrityRunbook).toContain("Completion Criteria");
  expect(citationIntegrityRunbook).toContain("20260618125000_enforce_agent_citation_chunk_scope.sql");
  expect(citationIntegrityRunbook).toContain("20260618125500_verify_agent_citation_chunk_scope_ready.sql");
  expect(citationIntegrityRunbook).toContain("20260618127000_harden_agent_citation_source_integrity.sql");
  expect(citationIntegrityRunbook).toContain("20260618127500_verify_agent_citation_source_integrity_ready.sql");
  expect(citationIntegrityRunbook).toContain("orphan citations");
  expect(citationIntegrityRunbook).toContain("chunkContentHash");
  expect(citationIntegrityRunbook).toContain("source-proof populate trigger");
  expect(citationIntegrityRunbook).toContain("lock_timeout = '5s'");
  expect(citationIntegrityRunbook).toContain("Expected result: `0`");
});

test("hardens checklist citation integrity at the database boundary", () => {
  expect(automaticMigrationNames).toContain("20260621123000_harden_checklist_citation_integrity");

  expect(checklistCitationIntegrityMigrationSql).toContain('LOCK TABLE "ChecklistFindingCitation", "ChecklistFinding", "ChecklistRun", "DocumentChunk", "Document"');
  expect(checklistCitationIntegrityMigrationSql).toContain("CREATE EXTENSION IF NOT EXISTS pgcrypto");
  expect(checklistCitationIntegrityMigrationSql).toContain("checklist_finding_citation_chunk_content_hash");
  expect(checklistCitationIntegrityMigrationSql).toContain("sha256");
  expect(checklistCitationIntegrityMigrationSql).toContain('"ChecklistFindingCitation_chunkContentHash_sha256_check"');
  expect(checklistCitationIntegrityMigrationSql).toContain('cf."documentId" <> cr."documentId"');
  expect(checklistCitationIntegrityMigrationSql).toContain('cfc."documentId" <> cf."documentId"');
  expect(checklistCitationIntegrityMigrationSql).toContain('cfc."documentId" <> cr."documentId"');
  expect(checklistCitationIntegrityMigrationSql).toContain('dc."documentId" <> cr."documentId"');
  expect(checklistCitationIntegrityMigrationSql).toContain('cfc."chunkContentHash" <> checklist_finding_citation_chunk_content_hash(dc.content)');
  expect(checklistCitationIntegrityMigrationSql).toContain("assert_checklist_finding_source_integrity");
  expect(checklistCitationIntegrityMigrationSql).toContain("assert_checklist_finding_citation_source_integrity");
  expect(checklistCitationIntegrityMigrationSql).toContain("populate_checklist_finding_source_proof");
  expect(checklistCitationIntegrityMigrationSql).toContain("populate_checklist_finding_citation_source_proof");
  expect(checklistCitationIntegrityMigrationSql).toContain('NEW."documentId" := resolved_document_id');
  expect(checklistCitationIntegrityMigrationSql).toContain('NEW."chunkContentHash" := resolved_chunk_content_hash');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE TRIGGER "ChecklistFinding_source_proof_populate"');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE TRIGGER "ChecklistFindingCitation_source_proof_populate"');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ChecklistFinding_source_integrity_check"');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ChecklistFindingCitation_source_integrity_check"');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ChecklistRun_citation_scope_check"');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ChecklistFinding_citation_scope_check"');
  expect(checklistCitationIntegrityMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "DocumentChunk_checklist_citation_scope_check"');
  expect(checklistCitationIntegrityMigrationSql).toContain('AFTER UPDATE OF "documentId", content, position, "pageNumber", section ON "DocumentChunk"');
  expect(checklistCitationIntegrityMigrationSql).toContain("DocumentChunk source fields cannot change while cited by checklist findings");
  expect(checklistCitationIntegrityMigrationSql).toContain("NOT DEFERRABLE");
  expect(checklistCitationIntegrityMigrationSql).not.toContain("ON DELETE SET NULL");

  expect(checklistCitationIntegrityReadinessSql).toContain("hardened checklist citation integrity");
  expect(checklistCitationIntegrityReadinessSql).toContain("ChecklistFinding still contains");
  expect(checklistCitationIntegrityReadinessSql).toContain("ChecklistFindingCitation still contains");
  expect(checklistCitationIntegrityReadinessSql).toContain("assert_checklist_finding_source_integrity(text,text)");
  expect(checklistCitationIntegrityReadinessSql).toContain("assert_checklist_finding_citation_source_integrity(text,text,text,text)");
  expect(checklistCitationIntegrityReadinessSql).toContain("Expected 2 enabled checklist source-proof populate triggers");
  expect(checklistCitationIntegrityReadinessSql).toContain("Expected 5 enabled checklist citation integrity constraint triggers");
  expect(checklistCitationIntegrityReadinessSql).toContain("trigger_metadata.tgconstraint <> 0");
  expect(checklistCitationIntegrityReadinessSql).toContain("trigger_metadata.tgenabled IN ('O', 'A')");

  expect(checklistCitationIntegrityChangeControl).toContain("Checklist Citation Integrity Change Control");
  expect(checklistCitationIntegrityChangeControl).toContain("prisma/migrations/20260621123000_harden_checklist_citation_integrity/migration.sql");
  expect(checklistCitationIntegrityChangeControl).toContain("prevents cited chunk source fields from changing while checklist citations exist");
  expect(checklistCitationIntegrityChangeControl).toContain("Owner approval: requested by owner on 2026-06-21");
});

test("adds a first-class checklist finding execution status", () => {
  expect(automaticMigrationNames).toContain("20260622143000_add_checklist_finding_execution_status");

  expect(prismaSchema).toContain("enum ChecklistFindingExecutionStatus");
  expect(prismaSchema).toContain("COMPLETED");
  expect(prismaSchema).toContain("FAILED");
  expect(prismaSchema).toMatch(/executionStatus\s+ChecklistFindingExecutionStatus @default\(COMPLETED\)/);
  expect(prismaSchema).toContain("@@index([documentId, executionStatus])");

  expect(checklistFindingExecutionStatusMigrationSql).toContain(
    'CREATE TYPE "ChecklistFindingExecutionStatus" AS ENUM (\'COMPLETED\', \'FAILED\')'
  );
  expect(checklistFindingExecutionStatusMigrationSql).toContain(
    'ADD COLUMN "executionStatus" "ChecklistFindingExecutionStatus" NOT NULL DEFAULT \'COMPLETED\''
  );
  expect(checklistFindingExecutionStatusMigrationSql).toContain(
    'CREATE INDEX "ChecklistFinding_documentId_executionStatus_idx"'
  );

  expect(checklistFindingExecutionStatusChangeControl).toContain("Checklist Finding Execution Status Change Control");
  expect(checklistFindingExecutionStatusChangeControl).toContain("Owner approval");
  expect(checklistFindingExecutionStatusChangeControl).toContain("Existing findings are classified as completed by default");
});

test("adds project-scoped checklist runs over project document memberships", () => {
  expect(automaticMigrationNames).toContain("20260629130000_add_project_checklist_runs");

  expect(prismaSchema).toContain("model ProjectChecklistRun");
  expect(prismaSchema).toMatch(/\bproject\s+Project\b/);
  expect(prismaSchema).toMatch(/\buserId\s+String\b/);
  expect(prismaSchema).toMatch(/\btotalDocuments\s+Int\s+@default\(0\)/);
  expect(prismaSchema).toMatch(/\bfailedDocuments\s+Int\s+@default\(0\)/);
  expect(prismaSchema).toMatch(/\bdocuments\s+ProjectChecklistRunDocument\[\]/);
  expect(prismaSchema).toContain("model ProjectChecklistRunDocument");
  expect(prismaSchema).toMatch(/\bprojectDocumentId\s+String\?/);
  expect(prismaSchema).toContain("@@unique([projectRunId, documentId])");

  expect(projectChecklistRunMigrationSql).toContain('CREATE TABLE "ProjectChecklistRun"');
  expect(projectChecklistRunMigrationSql).toContain('CREATE TABLE "ProjectChecklistRunDocument"');
  expect(projectChecklistRunMigrationSql).toContain('CREATE UNIQUE INDEX "ProjectChecklistRun_activeRunKey_key"');
  expect(projectChecklistRunMigrationSql).toContain('CREATE UNIQUE INDEX "ProjectChecklistRunDocument_projectRunId_documentId_key"');
  expect(projectChecklistRunMigrationSql).toContain('REFERENCES "Project"("id") ON DELETE CASCADE');
  expect(projectChecklistRunMigrationSql).toContain('REFERENCES "ProjectDocument"("id") ON DELETE SET NULL');
  expect(projectChecklistRunMigrationSql).toContain("populate_project_checklist_run_document_membership");
  expect(projectChecklistRunMigrationSql).toContain('INNER JOIN "ProjectDocument" pd');
  expect(projectChecklistRunMigrationSql).toContain('pd."projectId" = pcr."projectId"');
  expect(projectChecklistRunMigrationSql).toContain('pd."documentId" = NEW."documentId"');
  expect(projectChecklistRunMigrationSql).toContain('d."userId" = pcr."userId"');
  expect(projectChecklistRunMigrationSql).toContain("ProjectChecklistRunDocument must reference a current owned ProjectDocument membership");
  expect(projectChecklistRunMigrationSql).toContain('CREATE TRIGGER "ProjectChecklistRunDocument_membership_populate"');
});

test("adds persisted project matrix cells scoped to project checklist runs and member documents", () => {
  expect(automaticMigrationNames).toContain("20260629140000_add_project_matrix_cells");

  expect(prismaSchema).toContain("model ProjectMatrixCell");
  expect(prismaSchema).toMatch(/\bprojectRun\s+ProjectChecklistRun\b/);
  expect(prismaSchema).toMatch(/\bprojectRunDocument\s+ProjectChecklistRunDocument\b/);
  expect(prismaSchema).toMatch(/\bprojectDocumentId\s+String\b/);
  expect(prismaSchema).toMatch(/\bsourceFinding\s+ChecklistFinding\b/);
  expect(prismaSchema).toContain("model ProjectMatrixCellEvidence");
  expect(prismaSchema).toMatch(/\bevidence\s+ProjectMatrixCellEvidence\[\]/);
  expect(prismaSchema).toMatch(/\breviewerStatus\s+ChecklistReviewerStatus\s+@default\(PENDING\)/);
  expect(prismaSchema).toContain("@@unique([projectRunId, documentId, questionId])");
  expect(prismaSchema).toContain("@@index([reviewerStatus, updatedAt])");

  expect(projectMatrixCellMigrationSql).toContain('CREATE TABLE "ProjectMatrixCell"');
  expect(projectMatrixCellMigrationSql).not.toContain('CREATE TABLE "ProjectMatrixCellEvidence"');
  expect(projectMatrixCellMigrationSql).toContain('"projectRunId" TEXT NOT NULL');
  expect(projectMatrixCellMigrationSql).toContain('"projectRunDocumentId" TEXT NOT NULL');
  expect(projectMatrixCellMigrationSql).toContain('"projectDocumentId" TEXT NOT NULL');
  expect(projectMatrixCellMigrationSql).toContain('"sourceFindingId" TEXT NOT NULL');
  expect(projectMatrixCellMigrationSql).toContain('CREATE UNIQUE INDEX "ProjectMatrixCell_projectRunId_documentId_questionId_key"');
  expect(projectMatrixCellMigrationSql).toContain('REFERENCES "ProjectChecklistRun"("id") ON DELETE CASCADE');
  expect(projectMatrixCellMigrationSql).toContain('REFERENCES "ProjectChecklistRunDocument"("id") ON DELETE CASCADE');
  expect(projectMatrixCellMigrationSql).toContain('REFERENCES "ProjectDocument"("id") ON DELETE CASCADE');
  expect(projectMatrixCellMigrationSql).toContain('REFERENCES "ChecklistFinding"("id") ON DELETE CASCADE');
  expect(projectMatrixCellMigrationSql).toContain("populate_project_matrix_cell_scope");
  expect(projectMatrixCellMigrationSql).toContain('cf."documentId" = pcrd."documentId"');
  expect(projectMatrixCellMigrationSql).toContain('cr.id = pcrd."documentRunId"');
  expect(projectMatrixCellMigrationSql).toContain('cq."templateId" = pcr."templateId"');
  expect(projectMatrixCellMigrationSql).toContain('NEW."projectId" := resolved_project_id');
  expect(projectMatrixCellMigrationSql).toContain('CREATE TRIGGER "ProjectMatrixCell_scope_populate"');
});

test("adds project matrix evidence scoped to project cells and member document chunks", () => {
  expect(automaticMigrationNames).toContain("20260629150000_add_project_matrix_cell_evidence");

  expect(prismaSchema).toContain("model ProjectMatrixCellEvidence");
  expect(prismaSchema).toMatch(/\bcell\s+ProjectMatrixCell\b/);
  expect(prismaSchema).toMatch(/\bprojectRun\s+ProjectChecklistRun\b/);
  expect(prismaSchema).toMatch(/\bprojectRunDocument\s+ProjectChecklistRunDocument\b/);
  expect(prismaSchema).toMatch(/\bprojectDocumentId\s+String\b/);
  expect(prismaSchema).toMatch(/\bchunk\s+DocumentChunk\b/);
  expect(prismaSchema).toContain("chunkContentHash     String");
  expect(prismaSchema).toContain("verified             Boolean                     @default(true)");
  expect(prismaSchema).toContain("@@unique([cellId, citationIndex])");
  expect(prismaSchema).toContain("@@index([projectId, projectRunId])");

  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE TABLE "ProjectMatrixCellEvidence"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('"cellId" TEXT NOT NULL');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('"projectRunId" TEXT NOT NULL');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('"projectRunDocumentId" TEXT NOT NULL');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('"projectDocumentId" TEXT NOT NULL');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('"chunkContentHash" TEXT NOT NULL');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE UNIQUE INDEX "ProjectMatrixCellEvidence_cellId_citationIndex_key"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('REFERENCES "ProjectMatrixCell"("id") ON DELETE CASCADE');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('REFERENCES "ProjectChecklistRun"("id") ON DELETE CASCADE');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('REFERENCES "ProjectChecklistRunDocument"("id") ON DELETE CASCADE');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('REFERENCES "ProjectDocument"("id") ON DELETE CASCADE');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('REFERENCES "DocumentChunk"("id") ON DELETE CASCADE');
  expect(projectMatrixCellEvidenceMigrationSql).toContain("populate_project_matrix_cell_evidence_source_proof");
  expect(projectMatrixCellEvidenceMigrationSql).toContain('INNER JOIN "ChecklistFindingCitation" cfc');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('cfc."findingId" = pmc."sourceFindingId"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('cfc."citationIndex" = NEW."citationIndex"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('NEW."quotedText" := resolved_quoted_text');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('dc."documentId" = pmc."documentId"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('NEW."chunkContentHash" := resolved_chunk_content_hash');
  expect(projectMatrixCellEvidenceMigrationSql).toContain("assert_project_matrix_cell_evidence_source_integrity");
  expect(projectMatrixCellEvidenceMigrationSql).toContain('cfc."quotedText" = p_quoted_text');
  expect(projectMatrixCellEvidenceMigrationSql).toContain("ProjectMatrixCellEvidence source proof must match the project run, membership, source checklist citation, cited document chunk, and cited chunk content");
  expect(projectMatrixCellEvidenceMigrationSql).toContain('"chunkId", "citationIndex", "quotedText", "chunkPosition"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ProjectMatrixCellEvidence_source_integrity_check"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('AFTER UPDATE OF "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "sourceFindingId", "questionId" ON "ProjectMatrixCell"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain("ProjectMatrixCell source proof or project scope cannot change while project evidence exists");
  expect(projectMatrixCellEvidenceMigrationSql).toContain("validate_project_run_document_evidence_scope_change");
  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ProjectChecklistRunDocument_project_matrix_evidence_scope_check"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain("validate_project_document_evidence_scope_change");
  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ProjectDocument_project_matrix_evidence_scope_check"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "DocumentChunk_project_matrix_evidence_scope_check"');
  expect(projectMatrixCellEvidenceMigrationSql).toContain("validate_checklist_citation_project_matrix_evidence_source_change");
  expect(projectMatrixCellEvidenceMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ChecklistFindingCitation_project_matrix_evidence_source_check"');
});

test("hardens project checklist run document membership against direct membership id changes", () => {
  expect(automaticMigrationNames).toContain("20260630120000_harden_project_checklist_run_membership_scope");

  expect(projectChecklistRunMembershipHardeningMigrationSql).toContain("populate_project_checklist_run_document_membership");
  expect(projectChecklistRunMembershipHardeningMigrationSql).toContain('DROP TRIGGER IF EXISTS "ProjectChecklistRunDocument_membership_populate"');
  expect(projectChecklistRunMembershipHardeningMigrationSql).toContain(
    'BEFORE INSERT OR UPDATE OF "projectRunId", "projectId", "documentId", "projectDocumentId", "userId" ON "ProjectChecklistRunDocument"'
  );
  expect(projectChecklistRunMembershipHardeningMigrationSql).toContain('NEW."projectDocumentId" := resolved_project_document_id');
  expect(projectChecklistRunMembershipHardeningMigrationSql).toContain(
    "ProjectChecklistRunDocument must reference a current owned ProjectDocument membership"
  );
});

test("preserves project checklist run membership snapshots after project membership removal", () => {
  expect(automaticMigrationNames).toContain("20260630193000_preserve_project_run_snapshot_memberships");

  expect(prismaSchema).not.toMatch(/\bprojectDocument\s+ProjectDocument\??\b/);
  expect(projectRunSnapshotRetentionMigrationSql).toContain(
    'DROP CONSTRAINT IF EXISTS "ProjectChecklistRunDocument_projectDocumentId_fkey"'
  );
  expect(projectRunSnapshotRetentionMigrationSql).toContain('DROP CONSTRAINT IF EXISTS "ProjectMatrixCell_projectDocumentId_fkey"');
  expect(projectRunSnapshotRetentionMigrationSql).toContain(
    'DROP CONSTRAINT IF EXISTS "ProjectMatrixCellEvidence_projectDocumentId_fkey"'
  );
  expect(projectRunSnapshotRetentionMigrationSql).toContain("populate_project_matrix_cell_scope");
  expect(projectRunSnapshotRetentionMigrationSql).toContain("populate_project_matrix_cell_evidence_source_proof");
  expect(projectRunSnapshotRetentionMigrationSql).toContain("assert_project_matrix_cell_evidence_source_integrity");
  expect(projectRunSnapshotRetentionMigrationSql).toContain('pcrd."projectDocumentId"');
  expect(projectRunSnapshotRetentionMigrationSql).toContain('pmc."projectDocumentId"');
  expect(projectRunSnapshotRetentionMigrationSql).not.toContain('INNER JOIN "ProjectDocument" pd');
  expect(projectRunSnapshotRetentionMigrationSql).not.toContain('REFERENCES "ProjectDocument"("id")');
  expect(projectRunSnapshotRetentionMigrationSql).toContain(
    "ProjectMatrixCell must reference an owned project run document snapshot and source finding"
  );
  expect(projectRunSnapshotRetentionMigrationSql).toContain(
    "ProjectMatrixCellEvidence source proof must match the project run, membership snapshot"
  );
  expect(projectRunSnapshotRetentionChangeControl).toContain("Project Run Snapshot Retention Change Control");
  expect(projectRunSnapshotRetentionChangeControl).toContain('Approval status: approved by owner request "ok fix it"');
  expect(projectRunSnapshotRetentionChangeControl).toContain("New project checklist runs still require current owned project document membership");
});

test("hardens cell-scoped workflow trace events against source drift", () => {
  expect(automaticMigrationNames).toContain("20260630190000_harden_workflow_trace_event_scope");
  expect(workflowTraceScopeHardeningMigrationSql).toContain("assert_workflow_trace_project_matrix_cell_scope");
  expect(workflowTraceScopeHardeningMigrationSql).toContain('FROM "ProjectMatrixCell" pmc');
  expect(workflowTraceScopeHardeningMigrationSql).toContain('pcr."userId" = p_user_id');
  expect(workflowTraceScopeHardeningMigrationSql).toContain('pmc."sourceFindingId" = p_source_finding_id');
  expect(workflowTraceScopeHardeningMigrationSql).toContain('pcrd."projectDocumentId" = pmc."projectDocumentId"');
  expect(workflowTraceScopeHardeningMigrationSql).not.toContain('INNER JOIN "ProjectDocument" pd');
  expect(workflowTraceScopeHardeningMigrationSql).toContain(
    "WorkflowTraceEvent project matrix cell scope must match the owned project run, member document, source finding, and checklist question"
  );
  expect(workflowTraceScopeHardeningMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "WorkflowTraceEvent_project_matrix_cell_scope_check"');
  expect(workflowTraceScopeHardeningMigrationSql).toContain('AFTER UPDATE OF "projectRunId", "projectRunDocumentId", "projectId", "projectDocumentId", "documentId", "sourceFindingId", "questionId" ON "ProjectMatrixCell"');
  expect(workflowTraceScopeHardeningMigrationSql).toContain("ProjectMatrixCell source proof or project scope cannot change while workflow trace events exist");
  expect(workflowTraceScopeHardeningMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ProjectChecklistRunDocument_workflow_trace_scope_check"');
  expect(workflowTraceScopeHardeningMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "ChecklistFinding_workflow_trace_scope_check"');
});
