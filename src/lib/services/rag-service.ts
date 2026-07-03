import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError, notFound } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import { DATABASE_EMBEDDING_VECTOR_DIMENSIONS, requireEmbeddingProviderConfig, type EmbeddingProviderId } from "@/lib/env";
import { type EmbeddingVector } from "@/lib/embeddings";
import { buildOwnedProjectDocumentMembershipWhere } from "@/lib/services/project-service";
import {
  createEmbeddingBatchResults,
  createEmbeddingProviderBatchPlans,
  createEmbeddings,
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_REQUEST_TIMEOUT_MS
} from "@/lib/services/embedding-provider-service";

export { createEmbeddings, EMBEDDING_BATCH_SIZE, EMBEDDING_REQUEST_TIMEOUT_MS };

export type RagTransactionClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type RetrievedDocumentChunk = {
  id: string;
  documentId: string;
  content: string;
  pageNumber: number | null;
  section: string | null;
  position: number;
  similarity: number;
};

export type RetrievedProjectDocumentChunk = RetrievedDocumentChunk & {
  projectId: string;
  projectDocumentId: string;
};

export type RelevantDocumentChunksQuery = {
  query: string;
  limit?: number;
  minSimilarity?: number;
};

export type IndexDocumentChunksResult = {
  provider: EmbeddingProviderId;
  indexedChunkCount: number;
  newlyIndexedChunkCount: number;
  remainingUnembeddedChunkCount: number;
  totalChunkCount: number;
  sliceChunkCount: number;
};

const DEFAULT_RAG_QUERY_SEARCH_CONCURRENCY = 6;
const EXPECTED_DATABASE_EMBEDDING_VECTOR_TYPE = `vector(${DATABASE_EMBEDDING_VECTOR_DIMENSIONS})`;
const LEGACY_EMBEDDING_PROVIDER: EmbeddingProviderId = "voyage";

type RagVectorStorageReadinessRow = {
  embeddingColumnType: string | null;
  hasEmbeddingVectorColumn: boolean;
};

type RagVectorSearchReadinessRow = {
  hasSearchFunction: boolean;
  hasHnswIndex: boolean;
};

type ProjectRagVectorSearchReadinessRow = {
  hasProjectSearchFunction: boolean;
  hasHnswIndex: boolean;
};

type DocumentChunkForIndexing = {
  id: string;
  content: string;
};

type DocumentUnembeddedChunkCountRow = {
  unembeddedChunkCount: bigint | number | string | null;
};

type DocumentEmbeddingIndexingProgressRow = {
  totalChunkCount: bigint | number | string | null;
  unembeddedChunkCount: bigint | number | string | null;
};

type DocumentEmbeddingProviderStage = {
  metrics: Prisma.JsonValue | null;
};

type ProjectRetrievalMembership = {
  id: string;
  documentId: string;
};

type ProjectRetrievalScope = {
  memberships: ProjectRetrievalMembership[];
  projectDocumentIds: Set<string>;
  documentIds: Set<string>;
};

export type IndexDocumentChunksInput = {
  documentId: string;
  limit?: number;
  onBatchIndexed?: (progress: {
    provider: EmbeddingProviderId;
    batchIndexedCount: number;
    indexedChunkCount: number;
    newlyIndexedChunkCount: number;
    remainingUnembeddedChunkCount: number;
    totalChunkCount: number;
  }) => Promise<void>;
};

function normalizeDatabaseCount(value: bigint | number | string | null): number {
  if (typeof value === "bigint") {
    return Number(value);
  }

  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string") {
    return Number.parseInt(value, 10);
  }

  return 0;
}

function normalizeIndexingLimit(limit: number | undefined): number | null {
  if (limit === undefined) {
    return null;
  }

  const normalizedLimit = Math.trunc(limit);
  if (!Number.isFinite(normalizedLimit) || normalizedLimit < 1) {
    throw new AppError("Document chunk indexing limit must be at least 1.", "INTERNAL_ERROR", 500);
  }

  return normalizedLimit;
}

function vectorStorageNotReady(message: string): AppError {
  return new AppError(message, "CONFLICT", 409);
}

function getProviderFromStageMetrics(metrics: Prisma.JsonValue | null): EmbeddingProviderId | null {
  if (typeof metrics !== "object" || metrics === null || Array.isArray(metrics)) {
    return null;
  }

  return metrics.provider === "voyage" || metrics.provider === "jina" ? metrics.provider : null;
}

function getStorageReadinessIssue(readiness: RagVectorStorageReadinessRow): string | null {
  if (readiness.embeddingColumnType !== EXPECTED_DATABASE_EMBEDDING_VECTOR_TYPE) {
    return `RAG vector storage is not ready for ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}-dimension embeddings: expected DocumentChunk.embedding to be ${EXPECTED_DATABASE_EMBEDDING_VECTOR_TYPE}, found ${readiness.embeddingColumnType ?? "missing"}. Apply the production vector repair migration before indexing documents.`;
  }

  if (readiness.hasEmbeddingVectorColumn) {
    return 'RAG vector cutover is incomplete: DocumentChunk.embeddingVector still exists. Apply the manual vector cutover before indexing documents.';
  }

  return null;
}

async function mapWithBoundedConcurrency<TItem, TResult>(
  items: readonly TItem[],
  concurrencyLimit: number,
  task: (item: TItem, index: number) => Promise<TResult>
): Promise<TResult[]> {
  const normalizedLimit = Math.trunc(concurrencyLimit);
  if (!Number.isFinite(normalizedLimit) || normalizedLimit < 1) {
    throw new AppError("RAG query search concurrency limit must be at least 1.", "INTERNAL_ERROR", 500);
  }

  const results = new Array<TResult>(items.length);
  const workerCount = Math.min(normalizedLimit, items.length);
  let nextIndex = 0;
  let firstError: unknown = null;

  async function runWorker(): Promise<void> {
    while (firstError === null) {
      const currentIndex = nextIndex;
      nextIndex += 1;

      if (currentIndex >= items.length) {
        return;
      }

      try {
        results[currentIndex] = await task(items[currentIndex], currentIndex);
      } catch (error) {
        if (firstError === null) {
          firstError = error;
        }
        return;
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  if (firstError !== null) {
    throw firstError;
  }

  return results;
}

export async function assertRagVectorStorageReady(): Promise<void> {
  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<RagVectorStorageReadinessRow[]>`
    SELECT
      (
        SELECT format_type(attribute.atttypid, attribute.atttypmod)
        FROM pg_attribute attribute
        WHERE attribute.attrelid = to_regclass('"DocumentChunk"')
          AND attribute.attname = 'embedding'
          AND NOT attribute.attisdropped
      ) AS "embeddingColumnType",
      EXISTS (
        SELECT 1
        FROM pg_attribute attribute
        WHERE attribute.attrelid = to_regclass('"DocumentChunk"')
          AND attribute.attname = 'embeddingVector'
          AND NOT attribute.attisdropped
      ) AS "hasEmbeddingVectorColumn"
  `;
  const issue = getStorageReadinessIssue(
    rows[0] ?? {
      embeddingColumnType: null,
      hasEmbeddingVectorColumn: false
    }
  );

  if (issue) {
    throw vectorStorageNotReady(issue);
  }
}

export async function assertRagVectorSearchReady(): Promise<void> {
  await assertRagVectorStorageReady();

  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<RagVectorSearchReadinessRow[]>`
    SELECT
      to_regprocedure('match_document_chunks(text,text,vector,integer,double precision)') IS NOT NULL AS "hasSearchFunction",
      EXISTS (
        SELECT 1
        FROM pg_class index_class
        INNER JOIN pg_index index_metadata ON index_metadata.indexrelid = index_class.oid
        INNER JOIN pg_class table_class ON table_class.oid = index_metadata.indrelid
        INNER JOIN pg_am access_method ON access_method.oid = index_class.relam
        WHERE table_class.oid = '"DocumentChunk"'::regclass
          AND index_class.relname = 'DocumentChunk_embedding_hnsw_idx'
          AND access_method.amname = 'hnsw'
          AND index_metadata.indisready
          AND index_metadata.indisvalid
          AND pg_get_indexdef(index_class.oid) LIKE '%vector_cosine_ops%'
          AND EXISTS (
            SELECT 1
            FROM unnest(index_metadata.indkey) WITH ORDINALITY AS indexed_column(attnum, ordinal)
            INNER JOIN pg_attribute attribute
              ON attribute.attrelid = index_metadata.indrelid
              AND attribute.attnum = indexed_column.attnum
            WHERE indexed_column.ordinal = 1
              AND attribute.attname = 'embedding'
          )
      ) AS "hasHnswIndex"
  `;
  const readiness = rows[0];

  if (!readiness?.hasSearchFunction) {
    throw vectorStorageNotReady(
      "Document Q&A is temporarily unavailable because the RAG vector search function has not been installed. Apply the manual vector cutover before enabling Q&A."
    );
  }

  if (!readiness.hasHnswIndex) {
    throw vectorStorageNotReady(
      "Document Q&A is temporarily unavailable because the RAG vector search index is not ready. Build the HNSW index before enabling Q&A."
    );
  }
}

async function assertProjectRagVectorSearchReady(): Promise<void> {
  await assertRagVectorStorageReady();

  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<ProjectRagVectorSearchReadinessRow[]>`
    SELECT
      to_regprocedure('match_project_document_chunks(text,text,vector,integer,double precision,text)') IS NOT NULL AS "hasProjectSearchFunction",
      EXISTS (
        SELECT 1
        FROM pg_class index_class
        INNER JOIN pg_index index_metadata ON index_metadata.indexrelid = index_class.oid
        INNER JOIN pg_class table_class ON table_class.oid = index_metadata.indrelid
        INNER JOIN pg_am access_method ON access_method.oid = index_class.relam
        WHERE table_class.oid = '"DocumentChunk"'::regclass
          AND index_class.relname = 'DocumentChunk_embedding_hnsw_idx'
          AND access_method.amname = 'hnsw'
          AND index_metadata.indisready
          AND index_metadata.indisvalid
          AND pg_get_indexdef(index_class.oid) LIKE '%vector_cosine_ops%'
          AND EXISTS (
            SELECT 1
            FROM unnest(index_metadata.indkey) WITH ORDINALITY AS indexed_column(attnum, ordinal)
            INNER JOIN pg_attribute attribute
              ON attribute.attrelid = index_metadata.indrelid
              AND attribute.attnum = indexed_column.attnum
            WHERE indexed_column.ordinal = 1
              AND attribute.attname = 'embedding'
          )
      ) AS "hasHnswIndex"
  `;
  const readiness = rows[0];

  if (!readiness?.hasProjectSearchFunction) {
    throw vectorStorageNotReady(
      "Project search is temporarily unavailable because the project-scoped RAG vector search function has not been installed."
    );
  }

  if (!readiness.hasHnswIndex) {
    throw vectorStorageNotReady(
      "Project search is temporarily unavailable because the RAG vector search index is not ready. Build the HNSW index before enabling project search."
    );
  }
}

function formatVectorLiteral(embedding: EmbeddingVector): string {
  return `[${embedding.map((value) => String(value)).join(",")}]`;
}

function invalidEmbeddingProviderResponse(message: string): AppError {
  return new AppError(message, "PROCESSING_FAILED", 502);
}

async function updateDocumentChunkEmbeddings(
  tx: RagTransactionClient,
  input: {
    documentId: string;
    chunks: DocumentChunkForIndexing[];
    embeddings: EmbeddingVector[];
  }
): Promise<number> {
  if (input.chunks.length === 0) {
    return 0;
  }

  if (input.chunks.length !== input.embeddings.length) {
    throw invalidEmbeddingProviderResponse("Embedding generation returned incomplete results.");
  }

  const rows = input.chunks.map((chunk, index) => {
    const embedding = input.embeddings[index];
    if (!embedding) {
      throw invalidEmbeddingProviderResponse("Embedding generation returned incomplete results.");
    }

    return Prisma.sql`(${chunk.id}, ${formatVectorLiteral(embedding)}::vector)`;
  });

  return tx.$executeRaw`
    UPDATE "DocumentChunk" AS chunk
    SET "embedding" = embedding_update.embedding
    FROM (VALUES ${Prisma.join(rows)}) AS embedding_update(id, embedding)
    WHERE chunk."id" = embedding_update.id
      AND chunk."documentId" = ${input.documentId}
      AND chunk."embedding" IS NULL
  `;
}

export async function getDocumentEmbeddingIndexingProgress(documentId: string): Promise<{
  totalChunkCount: number;
  unembeddedChunkCount: number;
  indexedChunkCount: number;
}> {
  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<DocumentEmbeddingIndexingProgressRow[]>`
    SELECT
      count(*) AS "totalChunkCount",
      count(*) FILTER (WHERE embedding IS NULL) AS "unembeddedChunkCount"
    FROM "DocumentChunk"
    WHERE "documentId" = ${documentId}
  `;
  const totalChunkCount = normalizeDatabaseCount(rows[0]?.totalChunkCount ?? null);
  const unembeddedChunkCount = normalizeDatabaseCount(rows[0]?.unembeddedChunkCount ?? null);

  return {
    totalChunkCount,
    unembeddedChunkCount,
    indexedChunkCount: Math.max(totalChunkCount - unembeddedChunkCount, 0)
  };
}

async function getDocumentUnembeddedChunkCount(documentId: string): Promise<number> {
  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<DocumentUnembeddedChunkCountRow[]>`
    SELECT count(*) AS "unembeddedChunkCount"
    FROM "DocumentChunk"
    WHERE "documentId" = ${documentId}
      AND embedding IS NULL
  `;

  return normalizeDatabaseCount(rows[0]?.unembeddedChunkCount ?? null);
}

async function assertDocumentChunksIndexed(documentId: string): Promise<void> {
  const unembeddedChunkCount = await getDocumentUnembeddedChunkCount(documentId);
  if (unembeddedChunkCount > 0) {
    throw vectorStorageNotReady(
      `Document Q&A is temporarily unavailable while ${unembeddedChunkCount} document chunks are indexed for retrieval.`
    );
  }
}

async function getDocumentIndexedEmbeddingProvider(documentId: string): Promise<EmbeddingProviderId> {
  const prisma = getPrisma();
  const stage: DocumentEmbeddingProviderStage | null = await prisma.documentProcessingStage.findFirst({
    where: {
      documentId,
      stage: "EMBEDDING_INDEXING",
      status: "COMPLETED"
    },
    select: {
      metrics: true
    },
    orderBy: {
      completedAt: "desc"
    }
  });

  return getProviderFromStageMetrics(stage?.metrics ?? null) ?? LEGACY_EMBEDDING_PROVIDER;
}

async function assertDocumentEmbeddingProviderMatchesActiveProvider(
  documentId: string,
  activeProvider: EmbeddingProviderId
): Promise<void> {
  const indexedProvider = await getDocumentIndexedEmbeddingProvider(documentId);
  if (indexedProvider !== activeProvider) {
    throw vectorStorageNotReady(
      `Document Q&A is unavailable because this document was indexed with ${indexedProvider} embeddings, but the active embedding provider is ${activeProvider}. Re-index the document chunks with ${activeProvider} before querying it.`
    );
  }
}

async function resolveOwnedProjectRetrievalScope(input: {
  userId: string;
  projectId: string;
  documentId?: string;
}): Promise<ProjectRetrievalScope> {
  const prisma = getPrisma();
  const project = await prisma.project.findFirst({
    where: {
      id: input.projectId,
      userId: input.userId,
      archivedAt: null
    },
    select: {
      id: true
    }
  });

  if (!project) {
    throw notFound("Project");
  }

  const membershipWhere = buildOwnedProjectDocumentMembershipWhere({
    userId: input.userId,
    projectId: project.id,
    documentId: input.documentId
  });

  const memberships = input.documentId
    ? await prisma.projectDocument.findFirst({
        where: membershipWhere,
        select: {
          id: true,
          documentId: true
        }
      }).then((membership) => (membership ? [membership] : null))
    : await prisma.projectDocument.findMany({
        where: membershipWhere,
        select: {
          id: true,
          documentId: true
        },
        orderBy: {
          createdAt: "asc"
        }
      });

  if (memberships === null) {
    throw notFound("Project document membership");
  }

  return {
    memberships,
    projectDocumentIds: new Set(memberships.map((membership) => membership.id)),
    documentIds: new Set(memberships.map((membership) => membership.documentId))
  };
}

function filterProjectScopedRows(
  rows: RetrievedProjectDocumentChunk[],
  scope: ProjectRetrievalScope,
  projectId: string
): RetrievedProjectDocumentChunk[] {
  return rows.filter((row) =>
    row.projectId === projectId &&
    scope.projectDocumentIds.has(row.projectDocumentId) &&
    scope.documentIds.has(row.documentId)
  );
}

export async function indexDocumentChunks(input: IndexDocumentChunksInput): Promise<IndexDocumentChunksResult> {
  await assertRagVectorStorageReady();

  const prisma = getPrisma();
  const config = requireEmbeddingProviderConfig();
  const indexingLimit = normalizeIndexingLimit(input.limit);
  const initialProgress = await getDocumentEmbeddingIndexingProgress(input.documentId);
  const chunks = await prisma.$queryRaw<DocumentChunkForIndexing[]>`
    SELECT id, content
    FROM "DocumentChunk"
    WHERE "documentId" = ${input.documentId}
      AND embedding IS NULL
    ORDER BY position ASC
    ${indexingLimit === null ? Prisma.empty : Prisma.sql`LIMIT ${indexingLimit}`}
  `;

  if (chunks.length === 0) {
    return {
      provider: config.provider,
      indexedChunkCount: initialProgress.indexedChunkCount,
      newlyIndexedChunkCount: 0,
      remainingUnembeddedChunkCount: initialProgress.unembeddedChunkCount,
      totalChunkCount: initialProgress.totalChunkCount,
      sliceChunkCount: 0
    };
  }

  const batches = createEmbeddingProviderBatchPlans(config, chunks, "document", (chunk) => chunk.content);
  let newlyIndexedChunkCount = 0;
  let indexedChunkCount = initialProgress.indexedChunkCount;
  let remainingUnembeddedChunkCount = initialProgress.unembeddedChunkCount;

  for (const batch of batches) {
    const embeddingResults = await createEmbeddingBatchResults(config, batch.items, "document", (chunk) => chunk.content);

    for (const embeddingResult of embeddingResults) {
      const batchIndexedCount = await prisma.$transaction(async (tx) => updateDocumentChunkEmbeddings(tx, {
        documentId: input.documentId,
        chunks: embeddingResult.items,
        embeddings: embeddingResult.embeddings
      }));
      newlyIndexedChunkCount += batchIndexedCount;
      remainingUnembeddedChunkCount = Math.max(initialProgress.unembeddedChunkCount - newlyIndexedChunkCount, 0);
      indexedChunkCount = Math.min(initialProgress.totalChunkCount, initialProgress.indexedChunkCount + newlyIndexedChunkCount);
      await input.onBatchIndexed?.({
        provider: config.provider,
        batchIndexedCount,
        indexedChunkCount,
        newlyIndexedChunkCount,
        remainingUnembeddedChunkCount,
        totalChunkCount: initialProgress.totalChunkCount
      });
    }
  }

  const finalProgress = await getDocumentEmbeddingIndexingProgress(input.documentId);

  return {
    provider: config.provider,
    indexedChunkCount: finalProgress.indexedChunkCount,
    newlyIndexedChunkCount,
    remainingUnembeddedChunkCount: finalProgress.unembeddedChunkCount,
    totalChunkCount: finalProgress.totalChunkCount,
    sliceChunkCount: chunks.length
  };
}

export async function findRelevantDocumentChunks(input: {
  userId: string;
  documentId: string;
  query: string;
  limit?: number;
  minSimilarity?: number;
}): Promise<RetrievedDocumentChunk[]> {
  const [chunks] = await findRelevantDocumentChunksForQueries({
    userId: input.userId,
    documentId: input.documentId,
    queries: [
      {
        query: input.query,
        limit: input.limit,
        minSimilarity: input.minSimilarity
      }
    ]
  });

  return chunks ?? [];
}

export async function findRelevantDocumentChunksForQueries(input: {
  userId: string;
  documentId: string;
  queries: RelevantDocumentChunksQuery[];
  searchConcurrencyLimit?: number;
}): Promise<RetrievedDocumentChunk[][]> {
  if (input.queries.length === 0) {
    return [];
  }

  await assertRagVectorSearchReady();
  await assertDocumentChunksIndexed(input.documentId);
  const config = requireEmbeddingProviderConfig();
  await assertDocumentEmbeddingProviderMatchesActiveProvider(input.documentId, config.provider);

  const queryEmbeddings = await createEmbeddings(input.queries.map((query) => query.query), "query", config.provider);
  if (queryEmbeddings.length !== input.queries.length) {
    throw new AppError("Embedding generation returned incomplete results.", "PROCESSING_FAILED", 502);
  }

  const prisma = getPrisma();
  return mapWithBoundedConcurrency(
    input.queries,
    input.searchConcurrencyLimit ?? DEFAULT_RAG_QUERY_SEARCH_CONCURRENCY,
    async (query, index) => {
      const queryEmbedding = queryEmbeddings[index];
      if (!queryEmbedding) {
        throw new AppError("Embedding generation returned incomplete results.", "PROCESSING_FAILED", 502);
      }

      const rows = await prisma.$queryRaw<RetrievedDocumentChunk[]>`
        SELECT id, "documentId", content, "pageNumber", section, "position", similarity
        FROM match_document_chunks(
          ${input.userId},
          ${input.documentId},
          ${formatVectorLiteral(queryEmbedding)}::vector,
          ${query.limit ?? 8}::integer,
          ${query.minSimilarity ?? 0}::double precision
        )
      `;

      return rows.map((row) => ({
        id: row.id,
        documentId: row.documentId,
        content: row.content,
        pageNumber: row.pageNumber,
        section: row.section,
        position: row.position,
        similarity: Number(row.similarity)
      }));
    }
  );
}

export async function findRelevantProjectDocumentChunks(input: {
  userId: string;
  projectId: string;
  documentId?: string;
  query: string;
  limit?: number;
  minSimilarity?: number;
}): Promise<RetrievedProjectDocumentChunk[]> {
  const [chunks] = await findRelevantProjectDocumentChunksForQueries({
    userId: input.userId,
    projectId: input.projectId,
    documentId: input.documentId,
    queries: [
      {
        query: input.query,
        limit: input.limit,
        minSimilarity: input.minSimilarity
      }
    ]
  });

  return chunks ?? [];
}

export async function findRelevantProjectDocumentChunksForQueries(input: {
  userId: string;
  projectId: string;
  documentId?: string;
  queries: RelevantDocumentChunksQuery[];
  searchConcurrencyLimit?: number;
}): Promise<RetrievedProjectDocumentChunk[][]> {
  if (input.queries.length === 0) {
    return [];
  }

  const scope = await resolveOwnedProjectRetrievalScope({
    userId: input.userId,
    projectId: input.projectId,
    documentId: input.documentId
  });

  if (scope.memberships.length === 0) {
    return input.queries.map(() => []);
  }

  await assertProjectRagVectorSearchReady();

  for (const documentId of scope.documentIds) {
    await assertDocumentChunksIndexed(documentId);
  }

  const config = requireEmbeddingProviderConfig();
  for (const documentId of scope.documentIds) {
    await assertDocumentEmbeddingProviderMatchesActiveProvider(documentId, config.provider);
  }

  const queryEmbeddings = await createEmbeddings(input.queries.map((query) => query.query), "query", config.provider);
  if (queryEmbeddings.length !== input.queries.length) {
    throw new AppError("Embedding generation returned incomplete results.", "PROCESSING_FAILED", 502);
  }

  const prisma = getPrisma();
  return mapWithBoundedConcurrency(
    input.queries,
    input.searchConcurrencyLimit ?? DEFAULT_RAG_QUERY_SEARCH_CONCURRENCY,
    async (query, index) => {
      const queryEmbedding = queryEmbeddings[index];
      if (!queryEmbedding) {
        throw new AppError("Embedding generation returned incomplete results.", "PROCESSING_FAILED", 502);
      }

      const rows = await prisma.$queryRaw<RetrievedProjectDocumentChunk[]>`
        SELECT id, "projectId", "projectDocumentId", "documentId", content, "pageNumber", section, "position", similarity
        FROM match_project_document_chunks(
          ${input.userId},
          ${input.projectId},
          ${formatVectorLiteral(queryEmbedding)}::vector,
          ${query.limit ?? 8}::integer,
          ${query.minSimilarity ?? 0}::double precision,
          ${input.documentId ?? null}::text
        )
      `;

      return filterProjectScopedRows(rows, scope, input.projectId).map((row) => ({
        id: row.id,
        projectId: row.projectId,
        projectDocumentId: row.projectDocumentId,
        documentId: row.documentId,
        content: row.content,
        pageNumber: row.pageNumber,
        section: row.section,
        position: row.position,
        similarity: Number(row.similarity)
      }));
    }
  );
}
