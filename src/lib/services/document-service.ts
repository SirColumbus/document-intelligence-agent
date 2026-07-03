import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import type {
  Document,
  DocumentProcessingStageStatus,
  DocumentProcessingStageType,
  DocumentStatus,
  PrismaClient
} from "@prisma/client";
import { getPrisma } from "@/lib/server/prisma";
import { AppError, forbidden, notFound } from "@/lib/api-error";
import { buildOwnedProjectDocumentMembershipWhere } from "@/lib/services/project-service";
import {
  completeWorkflowPhaseTiming,
  failWorkflowPhaseTiming,
  startWorkflowPhaseTiming,
  type WorkflowPhaseTiming,
  type WorkflowPhaseTimingCounts,
  type WorkflowPhaseTimingModelIdentifiers
} from "@/lib/timing";
import type {
  AgentChatMessage,
  ChecklistRunDetails,
  DocumentDetails,
  DocumentIndexingProgress,
  DocumentProcessingStageDetails,
  DocumentProcessingStageMetrics,
  DocumentProcessingState,
  DocumentSummary,
  ProjectReference
} from "@/types/api";
import type { ExtractionJsonObject } from "@/types/extraction";

export type CreateDocumentInput = {
  userId: string;
  fileName: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  documentType?: Document["documentType"];
  description?: string | null;
  uploadRequestId?: string | null;
};

const PROCESSING_CLAIM_STATUSES = ["PENDING", "FAILED"] as const satisfies readonly DocumentStatus[];
export const STALE_PROCESSING_RUN_MS = 20 * 60 * 1000;
export const DOCUMENT_PROCESSING_RECOVERY_DEFAULT_BATCH_SIZE = 10;
const DEFAULT_DOCUMENT_LIST_TAKE = 50;
const MAX_DOCUMENT_LIST_TAKE = 100;
export const DOCUMENT_TEXT_SAVE_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 60_000
} as const;
const DASHBOARD_DOCUMENT_TAKE = 6;
const DASHBOARD_ACTIVE_QUEUE_STATUSES: DocumentStatus[] = ["PENDING", "PROCESSING", "FAILED"];
const PROCESSING_STAGE_ORDER = [
  "QUEUED",
  "TEXT_EXTRACTION",
  "CHUNKING",
  "EMBEDDING_INDEXING",
  "READY_FOR_CHECKLIST",
  "METADATA_EXTRACTION"
] as const satisfies readonly DocumentProcessingStageType[];

const DOCUMENT_PROCESSING_STAGE_SELECT = {
  processingRunId: true,
  stage: true,
  status: true,
  metrics: true,
  failureReason: true,
  startedAt: true,
  completedAt: true,
  failedAt: true,
  heartbeatAt: true,
  updatedAt: true
} as const satisfies Prisma.DocumentProcessingStageSelect;

const DOCUMENT_PROCESSING_STAGES_SELECT = {
  select: DOCUMENT_PROCESSING_STAGE_SELECT,
  orderBy: [
    { updatedAt: "desc" },
    { createdAt: "desc" }
  ],
  take: PROCESSING_STAGE_ORDER.length * 2
} as const satisfies Prisma.Document$processingStagesArgs;

const DOCUMENT_PROJECT_MEMBERSHIPS_SELECT = {
  select: {
    project: {
      select: {
        id: true,
        name: true
      }
    }
  },
  orderBy: {
    createdAt: "desc"
  },
  take: 1
} as const satisfies Prisma.Document$projectMembershipsArgs;

const RECOVERABLE_PROCESSING_STAGE_STATUSES: DocumentProcessingStageStatus[] = ["PENDING", "RUNNING", "FAILED"];
const RECOVERABLE_METADATA_STAGE_STATUSES: DocumentProcessingStageStatus[] = ["PENDING", "RUNNING"];
const METADATA_EXTRACTION_READY_STAGE_STATUSES: DocumentProcessingStageStatus[] = ["RUNNING", "COMPLETED"];
const STALE_PROCESSING_RECOVERY_SCAN_MULTIPLIER = 4;

const DOCUMENT_SUMMARY_SELECT = {
  id: true,
  fileName: true,
  displayName: true,
  description: true,
  projectMemberships: DOCUMENT_PROJECT_MEMBERSHIPS_SELECT,
  documentType: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  failureReason: true,
  processingRunId: true,
  processingStages: DOCUMENT_PROCESSING_STAGES_SELECT,
  _count: {
    select: {
      artifacts: true
    }
  }
} as const satisfies Prisma.DocumentSelect;

type DocumentSummaryRecord = Prisma.DocumentGetPayload<{
  select: typeof DOCUMENT_SUMMARY_SELECT;
}>;

const PROJECT_DOCUMENT_LIST_SELECT = {
  document: {
    select: {
      id: true,
      fileName: true,
      displayName: true,
      status: true,
      updatedAt: true
    }
  }
} as const satisfies Prisma.ProjectDocumentSelect;

type ProjectDocumentListRecord = Prisma.ProjectDocumentGetPayload<{
  select: typeof PROJECT_DOCUMENT_LIST_SELECT;
}>;

type DocumentProjectMembershipSource = {
  projectMemberships: readonly {
    project: ProjectReference;
  }[];
};

const DASHBOARD_DOCUMENT_SELECT = {
  id: true,
  fileName: true,
  displayName: true,
  description: true,
  projectMemberships: DOCUMENT_PROJECT_MEMBERSHIPS_SELECT,
  documentType: true,
  status: true,
  sizeBytes: true,
  createdAt: true,
  updatedAt: true,
  failureReason: true,
  processingRunId: true,
  processingStages: DOCUMENT_PROCESSING_STAGES_SELECT,
  _count: {
    select: {
      artifacts: true,
      chunks: true,
      citations: true
    }
  }
} as const satisfies Prisma.DocumentSelect;

type DashboardDocumentRecord = Prisma.DocumentGetPayload<{
  select: typeof DASHBOARD_DOCUMENT_SELECT;
}>;

const DASHBOARD_QUESTION_COUNT_SELECT = {
  documentId: true,
  _count: {
    select: {
      messages: {
        where: {
          role: "user"
        }
      }
    }
  }
} as const satisfies Prisma.AgentConversationSelect;

type DashboardQuestionCountRecord = Prisma.AgentConversationGetPayload<{
  select: typeof DASHBOARD_QUESTION_COUNT_SELECT;
}>;

const RECENT_QUESTION_SELECT = {
  id: true,
  updatedAt: true,
  document: {
    select: {
      id: true,
      fileName: true
    }
  },
  messages: {
    select: {
      id: true,
      role: true,
      content: true,
      createdAt: true,
      _count: {
        select: {
          citations: true
        }
      }
    },
    orderBy: {
      createdAt: "desc"
    },
    take: 8
  }
} as const satisfies Prisma.AgentConversationSelect;

type RecentQuestionConversationRecord = Prisma.AgentConversationGetPayload<{
  select: typeof RECENT_QUESTION_SELECT;
}>;

const DOCUMENT_CHECKLIST_RUN_SELECT = {
  id: true,
  documentId: true,
  userId: true,
  status: true,
  failureReason: true,
  totalQuestions: true,
  completedQuestions: true,
  verifiedFindingCount: true,
  missingEvidenceCount: true,
  citationSupportRate: true,
  averageConfidence: true,
  startedAt: true,
  completedAt: true,
  failedAt: true,
  createdAt: true,
  updatedAt: true,
  template: {
    select: {
      id: true,
      key: true,
      name: true,
      version: true
    }
  },
  findings: {
    orderBy: {
      question: {
        position: "asc"
      }
    },
    select: {
      id: true,
      status: true,
      executionStatus: true,
      riskLevel: true,
      answer: true,
      rationale: true,
      confidence: true,
      citationQuoteVerified: true,
      evidenceMissing: true,
      qualityIssues: true,
      reviewerStatus: true,
      reviewerNote: true,
      reviewedBy: true,
      reviewedAt: true,
      createdAt: true,
      updatedAt: true,
      question: {
        select: {
          id: true,
          key: true,
          label: true,
          prompt: true,
          position: true
        }
      },
      citations: {
        orderBy: {
          citationIndex: "asc"
        },
        select: {
          id: true,
          chunkId: true,
          citationIndex: true,
          quotedText: true,
          pageNumber: true,
          section: true,
          chunkPosition: true,
          relevanceScore: true,
          verified: true
        }
      }
    }
  }
} as const satisfies Prisma.ChecklistRunSelect;

type DocumentChecklistRunRecord = Prisma.ChecklistRunGetPayload<{
  select: typeof DOCUMENT_CHECKLIST_RUN_SELECT;
}>;

const DOCUMENT_WORKSPACE_SHELL_SELECT = {
  id: true,
  fileName: true,
  displayName: true,
  description: true,
  mimeType: true,
  sizeBytes: true,
  documentType: true,
  status: true,
  processingRunId: true,
  pageCount: true,
  failureReason: true,
  processingStages: DOCUMENT_PROCESSING_STAGES_SELECT,
  createdAt: true,
  updatedAt: true,
  extraction: {
    select: {
      type: true,
      confidence: true,
      updatedAt: true
    }
  },
  artifacts: {
    select: {
      id: true,
      type: true,
      currentVersionId: true
    },
    orderBy: { createdAt: "asc" }
  },
  _count: {
    select: {
      chunks: true
    }
  }
} as const satisfies Prisma.DocumentSelect;

type DocumentWorkspaceShellRecord = Prisma.DocumentGetPayload<{
  select: typeof DOCUMENT_WORKSPACE_SHELL_SELECT;
}>;

type DocumentStatusCount = {
  status: DocumentStatus;
  _count?: true | {
    _all?: number;
  };
};

type DocumentIndexedChunkCountRow = {
  indexedChunkCount: bigint | number | string | null;
};

type DashboardIndexedChunkCountRow = {
  documentId: string;
  indexedChunkCount: bigint | number | string | null;
};

type DocumentProcessingStageRecord = Prisma.DocumentProcessingStageGetPayload<{
  select: typeof DOCUMENT_PROCESSING_STAGE_SELECT;
}>;

const DOCUMENT_PROCESSING_STAGE_ATTEMPT_STAGE_SELECT = {
  stage: true,
  status: true,
  metrics: true,
  failureReason: true,
  startedAt: true,
  completedAt: true,
  failedAt: true
} as const satisfies Prisma.DocumentProcessingStageSelect;

type DocumentProcessingStageAttemptStageRecord = Prisma.DocumentProcessingStageGetPayload<{
  select: typeof DOCUMENT_PROCESSING_STAGE_ATTEMPT_STAGE_SELECT;
}>;

type DocumentProcessingStateSource = {
  status: DocumentStatus;
  failureReason: string | null;
  updatedAt: Date;
  pageCount?: number | null;
  processingRunId?: string | null;
  processingStages?: DocumentProcessingStageRecord[];
};

export type ProcessingClaim = {
  document: Document;
  processingRunId: string;
  previousStatus: DocumentStatus;
  queueStartedAt: Date | null;
  workerClaimedAt: Date;
};

export type CurrentProcessingRunDocument = Pick<
  Document,
  "id" | "userId" | "documentType" | "pageCount" | "processingRunId" | "status"
> & {
  extraction: {
    confidence: number;
  } | null;
};

export type DocumentMetadataExtractionRun = Pick<
  Document,
  "id" | "userId" | "documentType" | "rawText" | "processingRunId" | "status"
>;

export type RecoverableDocumentProcessingRun = Pick<
  Document,
  "id" | "userId" | "status" | "processingRunId" | "updatedAt"
> & {
  processingStages: DocumentProcessingStageRecord[];
};

type TransactionClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type CurrentProcessingRunMutation = (tx: TransactionClient) => Promise<void>;

export type PersistDocumentProcessingStageInput = {
  documentId: string;
  processingRunId: string;
  stage: DocumentProcessingStageType;
  metrics?: DocumentProcessingStageMetrics;
  failureReason?: string | null;
};

export type DocumentProcessingPhaseTimingInput = WorkflowPhaseTimingCounts &
  WorkflowPhaseTimingModelIdentifiers & {
    userId: string;
    documentId: string;
    processingRunId: string;
    stage: DocumentProcessingStageType;
    dedupeKey?: string | null;
    startedAt?: Date;
    now?: Date;
  };

export type DocumentProcessingPhaseTimingFailureInput = DocumentProcessingPhaseTimingInput & {
  id?: string;
  error?: unknown;
  errorClass?: string | null;
  errorCode?: string | null;
};

export type DocumentListFilters = {
  query?: string;
  createdFrom?: Date | null;
  projectId?: string | null;
  status?: DocumentStatus | null;
  skip?: number;
  take?: number;
  includeTotalCount?: boolean;
};

export type DocumentSummaryList = {
  documents: DocumentSummary[];
  totalCount: number;
  hasNextPage: boolean;
  totalCountExact: boolean;
};

export type ProjectDocumentListItem = {
  id: string;
  fileName: string;
  displayName: string;
  status: DocumentStatus;
  updatedAt: string;
};

export type ProjectDocumentSummaryList = {
  documents: ProjectDocumentListItem[];
  totalCount: number;
  hasNextPage: boolean;
  totalCountExact: boolean;
};

export type DocumentDashboardSummary = {
  totalDocuments: number;
  pendingDocuments: number;
  processingDocuments: number;
  extractedDocuments: number;
  failedDocumentCount: number;
  totalQuestions: number;
  totalCitations: number;
  documentsAddedThisWeek: number;
  questionsAskedThisWeek: number;
  activeQueue: DashboardDocumentSummary[];
  recentDocuments: DashboardDocumentSummary[];
  failedDocuments: DashboardDocumentSummary[];
  recentQuestions: DashboardQuestionSummary[];
};

export type DashboardDocumentOverview = Pick<
  DocumentDashboardSummary,
  | "totalDocuments"
  | "pendingDocuments"
  | "processingDocuments"
  | "extractedDocuments"
  | "failedDocumentCount"
  | "documentsAddedThisWeek"
  | "activeQueue"
  | "recentDocuments"
  | "failedDocuments"
>;

export type DashboardQuestionMetrics = Pick<DocumentDashboardSummary, "totalQuestions" | "totalCitations" | "questionsAskedThisWeek">;

export type DashboardDocumentSummary = DocumentSummary & {
  sizeBytes: number;
  chunkCount: number;
  questionCount: number;
  citationCount: number;
};

export type DashboardQuestionSummary = {
  id: string;
  documentId: string;
  documentName: string;
  question: string;
  answer: string;
  citationCount: number;
  createdAt: string;
};

export async function createDocument(input: CreateDocumentInput): Promise<Document> {
  const prisma = getPrisma();

  return prisma.document.create({
    data: {
      userId: input.userId,
      fileName: input.fileName,
      displayName: input.displayName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      storagePath: input.storagePath,
      status: "PENDING",
      documentType: input.documentType ?? "UNKNOWN",
      description: input.description ?? null,
      uploadRequestId: input.uploadRequestId ?? null
    }
  });
}

export async function findDocumentByUploadRequestId(input: {
  userId: string;
  uploadRequestId: string;
}): Promise<Document | null> {
  const prisma = getPrisma();

  return prisma.document.findUnique({
    where: {
      userId_uploadRequestId: {
        userId: input.userId,
        uploadRequestId: input.uploadRequestId
      }
    }
  });
}

export async function claimFailedUploadDocumentForRetry(input: {
  userId: string;
  uploadRequestId: string;
  failureReason: string;
}): Promise<Document | null> {
  const prisma = getPrisma();

  const update = await prisma.document.updateMany({
    where: {
      userId: input.userId,
      uploadRequestId: input.uploadRequestId,
      status: "FAILED",
      failureReason: input.failureReason,
      storagePath: "pending"
    },
    data: {
      status: "PENDING",
      failureReason: null
    }
  });

  if (update.count !== 1) {
    return null;
  }

  return findDocumentByUploadRequestId({
    userId: input.userId,
    uploadRequestId: input.uploadRequestId
  });
}

export function assertDocumentOwnership(document: Pick<Document, "userId">, userId: string): void {
  if (document.userId !== userId) {
    throw forbidden();
  }
}

export function canStartProcessing(status: DocumentStatus): boolean {
  return status === "PENDING" || status === "FAILED";
}

export function isRetryableStaleProcessingDocument(
  document: Pick<Document, "status"> &
    Partial<Pick<Document, "processingRunId" | "updatedAt">> & {
      processingStages?: DocumentProcessingStageRecord[];
    },
  now = new Date()
): boolean {
  if (
    document.status !== "PROCESSING" ||
    document.processingRunId === null ||
    document.processingRunId === undefined ||
    !(document.updatedAt instanceof Date)
  ) {
    return false;
  }

  const staleCandidateStage = getProcessingRecoveryCandidateStage(document);
  const heartbeatMs = getProcessingHeartbeatMs(staleCandidateStage, document.updatedAt);

  return heartbeatMs < now.getTime() - STALE_PROCESSING_RUN_MS;
}

function isRecoverablePendingProcessingDocument(
  document: Pick<Document, "status" | "updatedAt"> & {
    processingStages?: DocumentProcessingStageRecord[];
  },
  now: Date
): boolean {
  if (document.status !== "PENDING") {
    return false;
  }

  const runningQueuedStage = document.processingStages?.find((stage) =>
    stage.stage === "QUEUED" && stage.status === "RUNNING"
  );

  if (!runningQueuedStage) {
    return true;
  }

  return getProcessingHeartbeatMs(runningQueuedStage, document.updatedAt) < now.getTime() - STALE_PROCESSING_RUN_MS;
}

function getLatestReadyProcessingRunId(
  document: {
    processingStages?: DocumentProcessingStageRecord[];
  }
): string | null {
  const latestReadyStage = (document.processingStages ?? [])
    .filter((stage) => stage.stage === "READY_FOR_CHECKLIST" && stage.status === "COMPLETED")
    .sort((first, second) => second.updatedAt.getTime() - first.updatedAt.getTime())[0];

  return latestReadyStage?.processingRunId ?? null;
}

function getRecoverableExtractedMetadataStage(
  document: Pick<Document, "status" | "updatedAt"> & {
    processingStages?: DocumentProcessingStageRecord[];
  },
  now: Date
): DocumentProcessingStageRecord | null {
  if (document.status !== "EXTRACTED") {
    return null;
  }

  const readyProcessingRunId = getLatestReadyProcessingRunId(document);
  if (!readyProcessingRunId) {
    return null;
  }

  const metadataStage = (document.processingStages ?? []).find((stage) =>
    stage.processingRunId === readyProcessingRunId &&
    stage.stage === "METADATA_EXTRACTION" &&
    RECOVERABLE_METADATA_STAGE_STATUSES.includes(stage.status)
  );

  if (!metadataStage) {
    return null;
  }

  return getProcessingHeartbeatMs(metadataStage, document.updatedAt) < now.getTime() - STALE_PROCESSING_RUN_MS
    ? metadataStage
    : null;
}

function isRecoverableExtractedMetadataDocument(
  document: Pick<Document, "status" | "updatedAt"> & {
    processingStages?: DocumentProcessingStageRecord[];
  },
  now: Date
): boolean {
  return getRecoverableExtractedMetadataStage(document, now) !== null;
}

export function assertDocumentCanStartProcessing(
  document: Pick<Document, "status"> &
    Partial<Pick<Document, "processingRunId" | "updatedAt">> & {
      processingStages?: DocumentProcessingStageRecord[];
    }
): void {
  if (!canStartProcessing(document.status) && !isRetryableStaleProcessingDocument(document)) {
    throw new AppError("This document has already started processing.", "CONFLICT", 409);
  }
}

export async function getOwnedDocument(documentId: string, userId: string): Promise<Document> {
  const prisma = getPrisma();

  const document = await prisma.document.findUnique({
    where: { id: documentId }
  });

  if (!document) {
    throw notFound("Document");
  }

  assertDocumentOwnership(document, userId);
  if (document.archivedAt !== null) {
    throw notFound("Document");
  }

  return document;
}

export async function listDocumentsForUser(userId: string): Promise<
  DocumentSummaryRecord[]
> {
  const prisma = getPrisma();

  return prisma.document.findMany({
    where: { userId, archivedAt: null },
    select: DOCUMENT_SUMMARY_SELECT,
    orderBy: { createdAt: "desc" }
  });
}

export function toDocumentSummary(document: DocumentSummaryRecord): DocumentSummary {
  const processingState = buildDocumentProcessingState(document);

  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    project: getDocumentProjectReference(document),
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    artifactCount: document._count.artifacts,
    failureReason: document.failureReason,
    processingState
  };
}

function getDocumentProjectReference(document: DocumentProjectMembershipSource): ProjectReference | null {
  return document.projectMemberships[0]?.project ?? null;
}

function toProjectDocumentListItem(membership: ProjectDocumentListRecord): ProjectDocumentListItem {
  return {
    id: membership.document.id,
    fileName: membership.document.fileName,
    displayName: membership.document.displayName,
    status: membership.document.status,
    updatedAt: membership.document.updatedAt.toISOString()
  };
}

function toDashboardDocumentSummary(
  document: DashboardDocumentRecord,
  questionCountsByDocumentId: ReadonlyMap<string, number>,
  indexedChunkCountsByDocumentId: ReadonlyMap<string, number>
): DashboardDocumentSummary {
  const indexedChunkCount = indexedChunkCountsByDocumentId.get(document.id) ?? 0;
  const processingState = buildDocumentProcessingState(document, {
    totalChunks: document._count.chunks,
    indexedChunks: Math.min(Math.max(indexedChunkCount, 0), document._count.chunks)
  });

  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    project: getDocumentProjectReference(document),
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    artifactCount: document._count.artifacts,
    failureReason: document.failureReason,
    processingState,
    sizeBytes: document.sizeBytes,
    chunkCount: document._count.chunks,
    questionCount: questionCountsByDocumentId.get(document.id) ?? 0,
    citationCount: document._count.citations
  };
}

function buildQuestionCountsByDocumentId(records: readonly DashboardQuestionCountRecord[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const record of records) {
    counts.set(record.documentId, (counts.get(record.documentId) ?? 0) + record._count.messages);
  }

  return counts;
}

function toDashboardQuestionSummary(conversation: RecentQuestionConversationRecord): DashboardQuestionSummary | null {
  const messages = [...conversation.messages].sort((first, second) => first.createdAt.getTime() - second.createdAt.getTime());
  let latestQuestion: RecentQuestionConversationRecord["messages"][number] | null = null;
  let pairedAnswer: RecentQuestionConversationRecord["messages"][number] | null = null;

  for (const message of messages) {
    if (message.role === "user") {
      latestQuestion = message;
      pairedAnswer = null;
    } else if (message.role === "assistant" && latestQuestion) {
      pairedAnswer = message;
    }
  }

  if (!latestQuestion) {
    return null;
  }

  return {
    id: latestQuestion.id,
    documentId: conversation.document.id,
    documentName: conversation.document.fileName,
    question: latestQuestion.content,
    answer: pairedAnswer?.content ?? "Answer pending for this document.",
    citationCount: pairedAnswer?._count.citations ?? 0,
    createdAt: latestQuestion.createdAt.toISOString()
  };
}

function normalizeListTake(take: number | undefined): number {
  if (typeof take !== "number" || !Number.isFinite(take)) {
    return DEFAULT_DOCUMENT_LIST_TAKE;
  }

  return Math.min(Math.max(Math.trunc(take), 1), MAX_DOCUMENT_LIST_TAKE);
}

function normalizeListSkip(skip: number | undefined): number {
  if (typeof skip !== "number" || !Number.isFinite(skip)) {
    return 0;
  }

  return Math.max(Math.trunc(skip), 0);
}

function normalizeDocumentProcessingRecoveryBatchSize(batchSize: number | undefined): number {
  if (typeof batchSize !== "number" || !Number.isFinite(batchSize)) {
    return DOCUMENT_PROCESSING_RECOVERY_DEFAULT_BATCH_SIZE;
  }

  return Math.min(Math.max(Math.trunc(batchSize), 1), DOCUMENT_PROCESSING_RECOVERY_DEFAULT_BATCH_SIZE);
}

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeMetricNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function metricsToJson(metrics: DocumentProcessingStageMetrics | undefined): Prisma.InputJsonObject | undefined {
  if (!metrics) {
    return undefined;
  }

  const json: Record<string, Prisma.InputJsonValue> = {};
  const chunkCount = normalizeMetricNumber(metrics.chunkCount);
  const indexedChunkCount = normalizeMetricNumber(metrics.indexedChunkCount);
  const pageCount = normalizeMetricNumber(metrics.pageCount);
  const durationMs = normalizeMetricNumber(metrics.durationMs);
  const queueWaitMs = normalizeMetricNumber(metrics.queueWaitMs);
  const workerStartDelayMs = normalizeMetricNumber(metrics.workerStartDelayMs);

  if (chunkCount !== undefined) {
    json.chunkCount = chunkCount;
  }

  if (indexedChunkCount !== undefined) {
    json.indexedChunkCount = indexedChunkCount;
  }

  if (pageCount !== undefined) {
    json.pageCount = pageCount;
  }

  if (typeof metrics.provider === "string" && metrics.provider.trim().length > 0) {
    json.provider = metrics.provider.trim();
  }

  if (durationMs !== undefined) {
    json.durationMs = durationMs;
  }

  if (queueWaitMs !== undefined) {
    json.queueWaitMs = queueWaitMs;
  }

  if (workerStartDelayMs !== undefined) {
    json.workerStartDelayMs = workerStartDelayMs;
  }

  return Object.keys(json).length > 0 ? json : undefined;
}

function parseProcessingStageMetrics(value: Prisma.JsonValue | null): DocumentProcessingStageMetrics {
  if (!isRecord(value)) {
    return {};
  }

  const metrics: DocumentProcessingStageMetrics = {};
  const chunkCount = normalizeMetricNumber(value.chunkCount);
  const indexedChunkCount = normalizeMetricNumber(value.indexedChunkCount);
  const pageCount = normalizeMetricNumber(value.pageCount);
  const durationMs = normalizeMetricNumber(value.durationMs);
  const queueWaitMs = normalizeMetricNumber(value.queueWaitMs);
  const workerStartDelayMs = normalizeMetricNumber(value.workerStartDelayMs);

  if (chunkCount !== undefined) {
    metrics.chunkCount = chunkCount;
  }

  if (indexedChunkCount !== undefined) {
    metrics.indexedChunkCount = indexedChunkCount;
  }

  if (pageCount !== undefined) {
    metrics.pageCount = pageCount;
  }

  if (typeof value.provider === "string" && value.provider.trim().length > 0) {
    metrics.provider = value.provider.trim();
  }

  if (durationMs !== undefined) {
    metrics.durationMs = durationMs;
  }

  if (queueWaitMs !== undefined) {
    metrics.queueWaitMs = queueWaitMs;
  }

  if (workerStartDelayMs !== undefined) {
    metrics.workerStartDelayMs = workerStartDelayMs;
  }

  return metrics;
}

function processingStageLabel(stage: DocumentProcessingStageType): string {
  if (stage === "QUEUED") {
    return "Queued for processing";
  }

  if (stage === "TEXT_EXTRACTION") {
    return "Extracting text";
  }

  if (stage === "CHUNKING") {
    return "Chunking document";
  }

  if (stage === "EMBEDDING_INDEXING") {
    return "Indexing document";
  }

  if (stage === "METADATA_EXTRACTION") {
    return "Metadata extraction";
  }

  return "Ready for checklist";
}

function stageOrder(stage: DocumentProcessingStageType): number {
  return PROCESSING_STAGE_ORDER.indexOf(stage);
}

function isIncompleteProcessingStage(status: DocumentProcessingStageStatus): boolean {
  return status !== "COMPLETED" && status !== "SKIPPED";
}

function getActiveProcessingRunStages(
  document: Partial<Pick<Document, "processingRunId">> & {
    processingStages?: DocumentProcessingStageRecord[];
  }
): DocumentProcessingStageRecord[] {
  if (!document.processingRunId) {
    return [];
  }

  return (document.processingStages ?? []).filter((stage) => stage.processingRunId === document.processingRunId);
}

function getProcessingRecoveryCandidateStage(
  document: Partial<Pick<Document, "processingRunId">> & {
    processingStages?: DocumentProcessingStageRecord[];
  }
): DocumentProcessingStageRecord | undefined {
  const activeRunStages = getActiveProcessingRunStages(document);
  const runningStage = activeRunStages.find((stage) => stage.status === "RUNNING");

  if (runningStage) {
    return runningStage;
  }

  return [...activeRunStages]
    .sort((first, second) => stageOrder(first.stage) - stageOrder(second.stage))
    .find((stage) => isIncompleteProcessingStage(stage.status));
}

function toStageDetails(stage: DocumentProcessingStageRecord): DocumentProcessingStageDetails {
  return {
    stage: stage.stage,
    status: stage.status,
    startedAt: stage.startedAt?.toISOString() ?? null,
    completedAt: stage.completedAt?.toISOString() ?? null,
    failedAt: stage.failedAt?.toISOString() ?? null,
    heartbeatAt: stage.heartbeatAt?.toISOString() ?? null,
    updatedAt: stage.updatedAt.toISOString(),
    metrics: parseProcessingStageMetrics(stage.metrics),
    failureReason: stage.failureReason
  };
}

function getLatestProcessingRunId(document: DocumentProcessingStateSource): string | null {
  if (document.processingRunId) {
    return document.processingRunId;
  }

  return document.processingStages?.[0]?.processingRunId ?? null;
}

function getStageProgressMetric(
  stages: readonly DocumentProcessingStageDetails[],
  key: keyof Pick<DocumentProcessingStageMetrics, "chunkCount" | "indexedChunkCount" | "pageCount">
): number | undefined {
  for (const stage of [...stages].sort((first, second) => new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime())) {
    const value = stage.metrics[key];
    if (typeof value === "number") {
      return value;
    }
  }

  return undefined;
}

function getPersistedIndexingProgress(
  document: DocumentProcessingStateSource,
  totalChunks: number
): DocumentIndexingProgress | null {
  if (totalChunks <= 0) {
    return {
      totalChunks: 0,
      indexedChunks: 0
    };
  }

  const latestProcessingRunId = getLatestProcessingRunId(document);
  if (!latestProcessingRunId) {
    return null;
  }

  const stages = (document.processingStages ?? [])
    .filter((stage) => stage.processingRunId === latestProcessingRunId)
    .map(toStageDetails);
  const orderedStages = [
    ...stages.filter((stage) => stage.stage === "EMBEDDING_INDEXING" && stage.status === "COMPLETED"),
    ...stages.filter((stage) => !(stage.stage === "EMBEDDING_INDEXING" && stage.status === "COMPLETED"))
  ].sort((first, second) => {
    if (first.stage === "EMBEDDING_INDEXING" && first.status === "COMPLETED") {
      return -1;
    }

    if (second.stage === "EMBEDDING_INDEXING" && second.status === "COMPLETED") {
      return 1;
    }

    return new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime();
  });

  for (const stage of orderedStages) {
    const metricTotalChunks = stage.metrics.chunkCount;
    const metricIndexedChunks = stage.metrics.indexedChunkCount;
    if (typeof metricTotalChunks !== "number" || typeof metricIndexedChunks !== "number") {
      continue;
    }

    const indexedChunks = Math.min(Math.max(metricIndexedChunks, 0), totalChunks);
    if (document.status === "EXTRACTED" && indexedChunks < totalChunks) {
      return null;
    }

    return {
      totalChunks,
      indexedChunks
    };
  }

  return null;
}

function getProcessingHeartbeatMs(
  stage: DocumentProcessingStageRecord | undefined,
  documentUpdatedAt: Date
): number {
  return (stage?.heartbeatAt ?? stage?.updatedAt ?? documentUpdatedAt).getTime();
}

function buildStaleProcessingStageTimestampWhere(cutoff: Date): Prisma.DocumentProcessingStageWhereInput {
  return {
    OR: [
      { heartbeatAt: { lt: cutoff } },
      {
        heartbeatAt: null,
        updatedAt: { lt: cutoff }
      }
    ]
  };
}

function buildStaleProcessingClaimGuard(
  document: Pick<Document, "processingRunId" | "updatedAt"> & {
    processingStages?: DocumentProcessingStageRecord[];
  },
  cutoff: Date
): Prisma.DocumentWhereInput {
  const staleCandidateStage = getProcessingRecoveryCandidateStage(document);

  if (!staleCandidateStage) {
    return {
      updatedAt: { lt: cutoff }
    };
  }

  return {
    processingStages: {
      some: {
        processingRunId: staleCandidateStage.processingRunId,
        stage: staleCandidateStage.stage,
        status: staleCandidateStage.status,
        ...buildStaleProcessingStageTimestampWhere(cutoff)
      }
    }
  };
}

function buildProcessingMessage(input: {
  currentStage: DocumentProcessingStageType;
  stageStatus: DocumentProcessingStageStatus;
  stalled: boolean;
  failureReason: string | null;
  progress: DocumentProcessingState["progress"];
}): string {
  if (input.stalled) {
    return `${processingStageLabel(input.currentStage)} appears stalled. Retry processing.`;
  }

  if (input.stageStatus === "FAILED") {
    return input.failureReason ?? `${processingStageLabel(input.currentStage)} failed. Retry processing.`;
  }

  if (input.currentStage === "EMBEDDING_INDEXING" && input.stageStatus === "RUNNING" && input.progress.totalChunks > 0) {
    return `Indexing ${input.progress.indexedChunks}/${input.progress.totalChunks} chunks`;
  }

  return processingStageLabel(input.currentStage);
}

export function buildDocumentProcessingState(
  document: DocumentProcessingStateSource,
  indexingProgress?: DocumentIndexingProgress,
  now = new Date()
): DocumentProcessingState {
  const latestProcessingRunId = getLatestProcessingRunId(document);
  const stageRecords = latestProcessingRunId
    ? (document.processingStages ?? []).filter((stage) => stage.processingRunId === latestProcessingRunId)
    : [];
  const stages = stageRecords
    .map(toStageDetails)
    .sort((first, second) => stageOrder(first.stage) - stageOrder(second.stage));
  const latestRunningStage = stageRecords.find((stage) => stage.status === "RUNNING");
  const latestFailedStage = stageRecords.find((stage) => stage.status === "FAILED");
  const firstIncompleteStage = stages.find((stage) => stage.status !== "COMPLETED" && stage.status !== "SKIPPED");
  const firstIncompleteStageRecord = [...stageRecords]
    .sort((first, second) => stageOrder(first.stage) - stageOrder(second.stage))
    .find((stage) => stage.status !== "COMPLETED" && stage.status !== "SKIPPED");
  const metricChunkCount = getStageProgressMetric(stages, "chunkCount");
  const metricIndexedChunkCount = getStageProgressMetric(stages, "indexedChunkCount");
  const metricPageCount = getStageProgressMetric(stages, "pageCount");
  const totalChunks = indexingProgress?.totalChunks ?? metricChunkCount ?? 0;
  const indexedChunks = Math.min(Math.max(indexingProgress?.indexedChunks ?? metricIndexedChunkCount ?? 0, 0), totalChunks);
  const pageCount = document.pageCount ?? metricPageCount ?? null;
  const progress = {
    totalChunks,
    indexedChunks,
    pageCount,
    percent: totalChunks > 0 ? Math.round((indexedChunks / totalChunks) * 100) : 0
  };
  const hasQueuedOrRunningStage = latestRunningStage !== undefined;
  const staleCandidateStage = latestRunningStage ?? (document.status === "PROCESSING" ? firstIncompleteStageRecord : undefined);
  const heartbeatMs = getProcessingHeartbeatMs(staleCandidateStage, document.updatedAt);
  const stalled =
    staleCandidateStage !== undefined &&
    now.getTime() - heartbeatMs > STALE_PROCESSING_RUN_MS;

  let currentStage: DocumentProcessingStageType;
  let stageStatus: DocumentProcessingStageStatus;

  if (latestRunningStage) {
    currentStage = latestRunningStage.stage;
    stageStatus = latestRunningStage.status;
  } else if (document.status === "FAILED") {
    currentStage = latestFailedStage?.stage ?? firstIncompleteStage?.stage ?? "TEXT_EXTRACTION";
    stageStatus = "FAILED";
  } else if (document.status === "EXTRACTED") {
    const readyStage = stages.find((stage) => stage.stage === "READY_FOR_CHECKLIST");
    const isIndexed = progress.totalChunks > 0 && progress.indexedChunks === progress.totalChunks;
    const hasNoDurableStageOrProgress = stages.length === 0 && indexingProgress === undefined;
    currentStage = readyStage?.stage ?? (isIndexed || hasNoDurableStageOrProgress ? "READY_FOR_CHECKLIST" : "EMBEDDING_INDEXING");
    stageStatus = readyStage?.status ?? (isIndexed || hasNoDurableStageOrProgress ? "COMPLETED" : "PENDING");
  } else if (document.status === "PROCESSING") {
    currentStage = firstIncompleteStage?.stage ?? "TEXT_EXTRACTION";
    stageStatus = firstIncompleteStage?.status ?? "RUNNING";
  } else {
    currentStage = firstIncompleteStage?.stage ?? "QUEUED";
    stageStatus = firstIncompleteStage?.status ?? "RUNNING";
  }

  const retryable = stalled || (!hasQueuedOrRunningStage && (document.status === "PENDING" || document.status === "FAILED"));
  const failureReason = latestFailedStage?.failureReason ?? document.failureReason;

  return {
    currentStage,
    stageStatus,
    progress,
    retryable,
    stalled,
    message: buildProcessingMessage({
      currentStage,
      stageStatus,
      stalled,
      failureReason,
      progress
    }),
    stages
  };
}

export function createDocumentProcessingRunId(): string {
  return randomUUID();
}

export async function startDocumentProcessingPhaseTiming(
  input: DocumentProcessingPhaseTimingInput
): Promise<WorkflowPhaseTiming> {
  return startWorkflowPhaseTiming({
    ...input,
    phaseType: "DOCUMENT_PROCESSING",
    phaseName: input.stage
  });
}

export async function completeDocumentProcessingPhaseTiming(
  input: DocumentProcessingPhaseTimingInput & { id?: string }
): Promise<WorkflowPhaseTiming> {
  return completeWorkflowPhaseTiming({
    ...input,
    phaseType: "DOCUMENT_PROCESSING",
    phaseName: input.stage
  });
}

export async function failDocumentProcessingPhaseTiming(
  input: DocumentProcessingPhaseTimingFailureInput
): Promise<WorkflowPhaseTiming> {
  return failWorkflowPhaseTiming({
    ...input,
    phaseType: "DOCUMENT_PROCESSING",
    phaseName: input.stage
  });
}

async function upsertDocumentProcessingStage(
  tx: TransactionClient,
  input: PersistDocumentProcessingStageInput & {
    status: DocumentProcessingStageStatus;
    now: Date;
    startedAt?: Date | null;
    completedAt?: Date | null;
    failedAt?: Date | null;
    heartbeatAt?: Date | null;
    preserveStartedAtOnUpdate?: boolean;
  }
): Promise<DocumentProcessingStageAttemptStageRecord> {
  const metrics = metricsToJson(input.metrics);

  return tx.documentProcessingStage.upsert({
    where: {
      documentId_processingRunId_stage: {
        documentId: input.documentId,
        processingRunId: input.processingRunId,
        stage: input.stage
      }
    },
    update: {
      status: input.status,
      failureReason: input.failureReason ?? null,
      ...(metrics ? { metrics } : {}),
      ...(input.startedAt !== undefined && !input.preserveStartedAtOnUpdate ? { startedAt: input.startedAt } : {}),
      ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
      ...(input.failedAt !== undefined ? { failedAt: input.failedAt } : {}),
      ...(input.heartbeatAt !== undefined ? { heartbeatAt: input.heartbeatAt } : {})
    },
    create: {
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: input.stage,
      status: input.status,
      metrics,
      failureReason: input.failureReason ?? null,
      startedAt: input.startedAt ?? null,
      completedAt: input.completedAt ?? null,
      failedAt: input.failedAt ?? null,
      heartbeatAt: input.heartbeatAt ?? null,
      updatedAt: input.now
    },
    select: DOCUMENT_PROCESSING_STAGE_ATTEMPT_STAGE_SELECT
  });
}

function isTerminalProcessingStageStatus(status: DocumentProcessingStageStatus): boolean {
  return status === "COMPLETED" || status === "FAILED" || status === "SKIPPED";
}

function getStageAttemptDurationMs(stage: DocumentProcessingStageAttemptStageRecord): number | undefined {
  const finishedAt = stage.status === "FAILED"
    ? stage.failedAt
    : stage.completedAt;
  const metricDurationMs = parseProcessingStageMetrics(stage.metrics).durationMs;

  if (!stage.startedAt || !finishedAt) {
    return metricDurationMs;
  }

  return Math.max(finishedAt.getTime() - stage.startedAt.getTime(), 0);
}

async function appendDocumentProcessingStageAttempt(
  tx: TransactionClient,
  input: PersistDocumentProcessingStageInput & {
    status: DocumentProcessingStageStatus;
  },
  stage: DocumentProcessingStageAttemptStageRecord,
  previousStage: DocumentProcessingStageAttemptStageRecord | null
): Promise<void> {
  if (!isTerminalProcessingStageStatus(stage.status)) {
    return;
  }

  if (previousStage && isTerminalProcessingStageStatus(previousStage.status)) {
    return;
  }

  const skippedAt = stage.status === "SKIPPED" ? stage.completedAt : null;
  const duplicateAttempt = await tx.documentProcessingStageAttempt.findFirst({
    where: {
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: input.stage,
      status: stage.status,
      startedAt: stage.startedAt,
      completedAt: stage.status === "COMPLETED" ? stage.completedAt : null,
      failedAt: stage.status === "FAILED" ? stage.failedAt : null,
      skippedAt
    },
    select: {
      id: true
    }
  });

  if (duplicateAttempt) {
    return;
  }

  const latestAttempt = await tx.documentProcessingStageAttempt.aggregate({
    where: {
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: input.stage
    },
    _max: {
      attemptNumber: true
    }
  });
  const attemptNumber = (latestAttempt._max.attemptNumber ?? 0) + 1;
  const metrics = metricsToJson(parseProcessingStageMetrics(stage.metrics)) ?? metricsToJson(input.metrics);

  try {
    await tx.documentProcessingStageAttempt.create({
      data: {
        documentId: input.documentId,
        processingRunId: input.processingRunId,
        stage: input.stage,
        attemptNumber,
        status: stage.status,
        metrics: metrics ?? undefined,
        failureReason: stage.failureReason,
        failureCode: null,
        startedAt: stage.startedAt,
        completedAt: stage.status === "COMPLETED" ? stage.completedAt : null,
        failedAt: stage.status === "FAILED" ? stage.failedAt : null,
        skippedAt,
        durationMs: getStageAttemptDurationMs(stage)
      }
    });
  } catch (error) {
    if (isRecord(error) && error.code === "P2002") {
      return;
    }

    throw error;
  }
}

async function persistDocumentProcessingStage(
  tx: TransactionClient,
  input: PersistDocumentProcessingStageInput & {
    status: DocumentProcessingStageStatus;
    now: Date;
    startedAt?: Date | null;
    completedAt?: Date | null;
    failedAt?: Date | null;
    heartbeatAt?: Date | null;
    preserveStartedAtOnUpdate?: boolean;
  }
): Promise<void> {
  const previousStage = isTerminalProcessingStageStatus(input.status)
    ? await tx.documentProcessingStage.findUnique({
        where: {
          documentId_processingRunId_stage: {
            documentId: input.documentId,
            processingRunId: input.processingRunId,
            stage: input.stage
          }
        },
        select: DOCUMENT_PROCESSING_STAGE_ATTEMPT_STAGE_SELECT
      })
    : null;
  const stage = await upsertDocumentProcessingStage(tx, input);
  await appendDocumentProcessingStageAttempt(tx, input, stage, previousStage);
}

export type DocumentProcessingQueuedResult = {
  outboxId: string | null;
};

export async function recordDocumentProcessingQueued(input: {
  documentId: string;
  processingRunId: string;
  dispatch?: {
    userId: string;
    eventName: string;
  };
}): Promise<DocumentProcessingQueuedResult> {
  const prisma = getPrisma();
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    await upsertDocumentProcessingStage(tx, {
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: "QUEUED",
      status: "RUNNING",
      now,
      startedAt: now,
      completedAt: null,
      failedAt: null,
      heartbeatAt: now,
      preserveStartedAtOnUpdate: true
    });

    if (input.dispatch) {
      const outbox = await tx.documentProcessingQueueOutbox.upsert({
        where: {
          documentId_processingRunId_eventName: {
            documentId: input.documentId,
            processingRunId: input.processingRunId,
            eventName: input.dispatch.eventName
          }
        },
        update: {
          userId: input.dispatch.userId
        },
        create: {
          documentId: input.documentId,
          userId: input.dispatch.userId,
          processingRunId: input.processingRunId,
          eventName: input.dispatch.eventName,
          status: "PENDING",
          nextAttemptAt: now
        },
        select: {
          id: true
        }
      });

      return {
        outboxId: outbox.id
      };
    }

    return {
      outboxId: null
    };
  });
}

export async function initializeDocumentProcessingStages(input: {
  documentId: string;
  processingRunId: string;
}): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    for (const stage of PROCESSING_STAGE_ORDER) {
      if (stage === "QUEUED") {
        continue;
      }

      await upsertDocumentProcessingStage(tx, {
        documentId: input.documentId,
        processingRunId: input.processingRunId,
        stage,
        status: "PENDING",
        now,
        startedAt: null,
        completedAt: null,
        failedAt: null,
        heartbeatAt: null
      });
    }
  });
}

export async function startDocumentProcessingStage(input: PersistDocumentProcessingStageInput): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await persistDocumentProcessingStage(tx, {
      ...input,
      status: "RUNNING",
      now,
      startedAt: now,
      completedAt: null,
      failedAt: null,
      heartbeatAt: now
    });
  });
}

export async function completeDocumentProcessingStage(input: PersistDocumentProcessingStageInput): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await persistDocumentProcessingStage(tx, {
      ...input,
      status: "COMPLETED",
      now,
      completedAt: now,
      failedAt: null,
      heartbeatAt: now
    });
  });
}

export async function skipDocumentProcessingStage(input: PersistDocumentProcessingStageInput): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await persistDocumentProcessingStage(tx, {
      ...input,
      status: "SKIPPED",
      now,
      completedAt: now,
      failedAt: null,
      heartbeatAt: now
    });
  });
}

export async function failDocumentProcessingStage(input: PersistDocumentProcessingStageInput): Promise<void> {
  const prisma = getPrisma();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await persistDocumentProcessingStage(tx, {
      ...input,
      status: "FAILED",
      now,
      completedAt: null,
      failedAt: now,
      heartbeatAt: now
    });
  });
}

export async function heartbeatDocumentProcessingStage(input: PersistDocumentProcessingStageInput): Promise<boolean> {
  const prisma = getPrisma();
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const update = await tx.document.updateMany({
      where: {
        id: input.documentId,
        status: "PROCESSING",
        processingRunId: input.processingRunId,
        archivedAt: null
      },
      data: {
        updatedAt: now
      }
    });

    if (update.count !== 1) {
      return false;
    }

    await persistDocumentProcessingStage(tx, {
      ...input,
      status: "RUNNING",
      now,
      heartbeatAt: now
    });

    return true;
  });
}

async function getDocumentIndexingProgress(
  prisma: PrismaClient,
  document: DocumentProcessingStateSource,
  documentId: string,
  totalChunks: number
): Promise<DocumentIndexingProgress> {
  const persistedProgress = getPersistedIndexingProgress(document, totalChunks);
  if (persistedProgress) {
    return persistedProgress;
  }

  if (totalChunks <= 0) {
    return {
      totalChunks: 0,
      indexedChunks: 0
    };
  }

  const normalizedDocumentId = String(documentId);
  const rows = await prisma.$queryRaw<DocumentIndexedChunkCountRow[]>`
    SELECT count(*) AS "indexedChunkCount"
    FROM "DocumentChunk"
    WHERE "documentId" = CAST(${normalizedDocumentId} AS text)
      AND "embedding" IS NOT NULL
  `;
  const indexedChunks = normalizeDatabaseCount(rows?.[0]?.indexedChunkCount ?? null);

  return {
    totalChunks,
    indexedChunks: Math.min(Math.max(indexedChunks, 0), totalChunks)
  };
}

function getStaleProcessingRunCutoff(now = new Date()): Date {
  return new Date(now.getTime() - STALE_PROCESSING_RUN_MS);
}

function buildDocumentListWhere(userId: string, filters: DocumentListFilters): Prisma.DocumentWhereInput {
  const query = filters.query?.trim();
  const where: Prisma.DocumentWhereInput = { userId, archivedAt: null };

  if (query) {
    where.OR = [
      { id: query },
      {
        fileName: {
          contains: query,
          mode: "insensitive"
        }
      },
      {
        displayName: {
          contains: query,
          mode: "insensitive"
        }
      }
    ];
  }

  if (filters.createdFrom) {
    where.createdAt = {
      gte: filters.createdFrom
    };
  }

  if (filters.projectId) {
    where.projectMemberships = {
      some: {
        userId,
        projectId: filters.projectId,
        project: {
          userId,
          archivedAt: null
        }
      }
    };
  }

  if (filters.status) {
    where.status = filters.status;
  }

  return where;
}

function countByStatus(counts: readonly DocumentStatusCount[], status: DocumentStatus): number {
  const count = counts.find((item) => item.status === status)?._count;
  if (!count || count === true) {
    return 0;
  }

  return count._all ?? 0;
}

export async function listDocumentSummariesForUser(userId: string, filters: DocumentListFilters = {}): Promise<DocumentSummaryList> {
  const prisma = getPrisma();
  const where = buildDocumentListWhere(userId, filters);
  const take = normalizeListTake(filters.take);
  const skip = normalizeListSkip(filters.skip);
  const includeTotalCount = filters.includeTotalCount ?? true;

  if (!includeTotalCount) {
    const records = await prisma.document.findMany({
      where,
      select: DOCUMENT_SUMMARY_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take: take + 1
    });
    const hasNextPage = records.length > take;
    const documents = records.slice(0, take).map(toDocumentSummary);

    return {
      documents,
      totalCount: skip + documents.length + (hasNextPage ? 1 : 0),
      hasNextPage,
      totalCountExact: !hasNextPage
    };
  }

  const [documents, totalCount] = await prisma.$transaction([
    prisma.document.findMany({
      where,
      select: DOCUMENT_SUMMARY_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take
    }),
    prisma.document.count({ where })
  ]);

  return {
    documents: documents.map(toDocumentSummary),
    totalCount,
    hasNextPage: skip + documents.length < totalCount,
    totalCountExact: true
  };
}

export async function listProjectDocumentSummariesForUser(
  userId: string,
  projectId: string,
  filters: Pick<DocumentListFilters, "includeTotalCount" | "skip" | "take"> = {}
): Promise<ProjectDocumentSummaryList> {
  const prisma = getPrisma();
  const where = buildOwnedProjectDocumentMembershipWhere({
    userId,
    projectId
  });
  const take = normalizeListTake(filters.take);
  const skip = normalizeListSkip(filters.skip);
  const includeTotalCount = filters.includeTotalCount ?? true;

  if (!includeTotalCount) {
    const records = await prisma.projectDocument.findMany({
      where,
      select: PROJECT_DOCUMENT_LIST_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take: take + 1
    });
    const hasNextPage = records.length > take;
    const documents = records.slice(0, take).map(toProjectDocumentListItem);

    return {
      documents,
      totalCount: skip + documents.length + (hasNextPage ? 1 : 0),
      hasNextPage,
      totalCountExact: !hasNextPage
    };
  }

  const [documents, totalCount] = await prisma.$transaction([
    prisma.projectDocument.findMany({
      where,
      select: PROJECT_DOCUMENT_LIST_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take
    }),
    prisma.projectDocument.count({ where })
  ]);

  return {
    documents: documents.map(toProjectDocumentListItem),
    totalCount,
    hasNextPage: skip + documents.length < totalCount,
    totalCountExact: true
  };
}

function getDashboardWeekStart(now = new Date()): Date {
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - now.getDay());
  weekStart.setHours(0, 0, 0, 0);
  return weekStart;
}

async function getDashboardQuestionCountsForDocuments(
  userId: string,
  documentIds: readonly string[]
): Promise<Map<string, number>> {
  const prisma = getPrisma();
  const uniqueDocumentIds = Array.from(new Set(documentIds.map(String)));
  if (uniqueDocumentIds.length === 0) {
    return new Map<string, number>();
  }

  const questionCountRecords = await prisma.agentConversation.findMany({
    where: {
      userId,
      documentId: {
        in: uniqueDocumentIds
      },
      document: {
        userId
      }
    },
    select: DASHBOARD_QUESTION_COUNT_SELECT
  });

  return buildQuestionCountsByDocumentId(questionCountRecords);
}

async function getDashboardIndexedChunkCountsForDocuments(
  documentIds: readonly string[]
): Promise<Map<string, number>> {
  const prisma = getPrisma();
  const uniqueDocumentIds = Array.from(new Set(documentIds.map(String)));
  if (uniqueDocumentIds.length === 0) {
    return new Map<string, number>();
  }

  const rows = await prisma.$queryRaw<DashboardIndexedChunkCountRow[]>`
    SELECT "documentId", count(*) AS "indexedChunkCount"
    FROM "DocumentChunk"
    WHERE "documentId" = ANY(ARRAY[${Prisma.join(uniqueDocumentIds)}]::text[])
      AND "embedding" IS NOT NULL
    GROUP BY "documentId"
  `;
  const counts = new Map<string, number>();

  for (const row of rows) {
    counts.set(row.documentId, normalizeDatabaseCount(row.indexedChunkCount));
  }

  return counts;
}

export async function getDashboardDocumentOverview(userId: string): Promise<DashboardDocumentOverview> {
  const prisma = getPrisma();
  const weekStart = getDashboardWeekStart();
  const statusCounts = await prisma.document.groupBy({
    by: ["status"] as const,
    where: { userId, archivedAt: null },
    orderBy: { status: "asc" },
    _count: { _all: true }
  });
  const activeQueueRecords = await prisma.document.findMany({
    where: {
      userId,
      archivedAt: null,
      status: { in: DASHBOARD_ACTIVE_QUEUE_STATUSES }
    },
    select: DASHBOARD_DOCUMENT_SELECT,
    orderBy: { createdAt: "desc" },
    take: DASHBOARD_DOCUMENT_TAKE
  });
  const latestRecords = await prisma.document.findMany({
    where: { userId, archivedAt: null },
    select: DASHBOARD_DOCUMENT_SELECT,
    orderBy: { createdAt: "desc" },
    take: DASHBOARD_DOCUMENT_TAKE
  });
  const failedRecords = await prisma.document.findMany({
    where: {
      userId,
      archivedAt: null,
      status: "FAILED"
    },
    select: DASHBOARD_DOCUMENT_SELECT,
    orderBy: { updatedAt: "desc" },
    take: 3
  });
  const documentsAddedThisWeek = await prisma.document.count({
    where: {
      userId,
      archivedAt: null,
      createdAt: {
        gte: weekStart
      }
    }
  });

  const dashboardDocumentIds = [...activeQueueRecords, ...latestRecords, ...failedRecords].map((document) => document.id);
  const [questionCountsByDocumentId, indexedChunkCountsByDocumentId] = await Promise.all([
    getDashboardQuestionCountsForDocuments(userId, dashboardDocumentIds),
    getDashboardIndexedChunkCountsForDocuments(dashboardDocumentIds)
  ]);
  const pendingDocuments = countByStatus(statusCounts, "PENDING");
  const processingDocuments = countByStatus(statusCounts, "PROCESSING");
  const extractedDocuments = countByStatus(statusCounts, "EXTRACTED");
  const failedDocumentCount = countByStatus(statusCounts, "FAILED");
  const activeQueue = activeQueueRecords.map((document) =>
    toDashboardDocumentSummary(document, questionCountsByDocumentId, indexedChunkCountsByDocumentId)
  );
  const latestDocuments = latestRecords.map((document) =>
    toDashboardDocumentSummary(document, questionCountsByDocumentId, indexedChunkCountsByDocumentId)
  );

  return {
    totalDocuments: pendingDocuments + processingDocuments + extractedDocuments + failedDocumentCount,
    pendingDocuments,
    processingDocuments,
    extractedDocuments,
    failedDocumentCount,
    documentsAddedThisWeek,
    activeQueue,
    recentDocuments: activeQueue.length > 0 ? activeQueue : latestDocuments,
    failedDocuments: failedRecords.map((document) =>
      toDashboardDocumentSummary(document, questionCountsByDocumentId, indexedChunkCountsByDocumentId)
    )
  };
}

export async function getDashboardQuestionMetrics(userId: string): Promise<DashboardQuestionMetrics> {
  const prisma = getPrisma();
  const weekStart = getDashboardWeekStart();
  const totalQuestions = await prisma.agentMessage.count({
    where: {
      role: "user",
      conversation: {
        userId,
        document: {
          userId
        }
      }
    }
  });
  const totalCitations = await prisma.agentMessageCitation.count({
    where: {
      document: {
        userId
      }
    }
  });
  const questionsAskedThisWeek = await prisma.agentMessage.count({
    where: {
      role: "user",
      createdAt: {
        gte: weekStart
      },
      conversation: {
        userId,
        document: {
          userId
        }
      }
    }
  });

  return {
    totalQuestions,
    totalCitations,
    questionsAskedThisWeek
  };
}

export async function getRecentDashboardQuestions(userId: string): Promise<DashboardQuestionSummary[]> {
  const prisma = getPrisma();

  const recentQuestionRecords = await prisma.agentConversation.findMany({
    where: {
      userId,
      document: {
        userId
      }
    },
    select: RECENT_QUESTION_SELECT,
    orderBy: {
      updatedAt: "desc"
    },
    take: 4
  });

  return recentQuestionRecords.map(toDashboardQuestionSummary).filter((question) => question !== null);
}

export async function getDocumentDashboardSummary(userId: string): Promise<DocumentDashboardSummary> {
  const prisma = getPrisma();
  const weekStart = getDashboardWeekStart();

  const statusCounts = await prisma.document.groupBy({
    by: ["status"] as const,
    where: { userId, archivedAt: null },
    orderBy: { status: "asc" },
    _count: { _all: true }
  });
  const activeQueueRecords = await prisma.document.findMany({
    where: {
      userId,
      archivedAt: null,
      status: { in: DASHBOARD_ACTIVE_QUEUE_STATUSES }
    },
    select: DASHBOARD_DOCUMENT_SELECT,
    orderBy: { createdAt: "desc" },
    take: DASHBOARD_DOCUMENT_TAKE
  });
  const latestRecords = await prisma.document.findMany({
    where: { userId, archivedAt: null },
    select: DASHBOARD_DOCUMENT_SELECT,
    orderBy: { createdAt: "desc" },
    take: DASHBOARD_DOCUMENT_TAKE
  });
  const failedRecords = await prisma.document.findMany({
    where: {
      userId,
      archivedAt: null,
      status: "FAILED"
    },
    select: DASHBOARD_DOCUMENT_SELECT,
    orderBy: { updatedAt: "desc" },
    take: 3
  });
  const questionMetrics = await getDashboardQuestionMetrics(userId);
  const documentsAddedThisWeek = await prisma.document.count({
    where: {
      userId,
      archivedAt: null,
      createdAt: {
        gte: weekStart
      }
    }
  });
  const recentQuestions = await getRecentDashboardQuestions(userId);

  const dashboardDocumentIds = [...activeQueueRecords, ...latestRecords, ...failedRecords].map((document) => document.id);
  const [questionCountsByDocumentId, indexedChunkCountsByDocumentId] = await Promise.all([
    getDashboardQuestionCountsForDocuments(userId, dashboardDocumentIds),
    getDashboardIndexedChunkCountsForDocuments(dashboardDocumentIds)
  ]);
  const pendingDocuments = countByStatus(statusCounts, "PENDING");
  const processingDocuments = countByStatus(statusCounts, "PROCESSING");
  const extractedDocuments = countByStatus(statusCounts, "EXTRACTED");
  const failedDocumentCount = countByStatus(statusCounts, "FAILED");
  const activeQueue = activeQueueRecords.map((document) =>
    toDashboardDocumentSummary(document, questionCountsByDocumentId, indexedChunkCountsByDocumentId)
  );
  const latestDocuments = latestRecords.map((document) =>
    toDashboardDocumentSummary(document, questionCountsByDocumentId, indexedChunkCountsByDocumentId)
  );

  return {
    totalDocuments: pendingDocuments + processingDocuments + extractedDocuments + failedDocumentCount,
    pendingDocuments,
    processingDocuments,
    extractedDocuments,
    failedDocumentCount,
    totalQuestions: questionMetrics.totalQuestions,
    totalCitations: questionMetrics.totalCitations,
    documentsAddedThisWeek,
    questionsAskedThisWeek: questionMetrics.questionsAskedThisWeek,
    activeQueue,
    recentDocuments: activeQueue.length > 0 ? activeQueue : latestDocuments,
    failedDocuments: failedRecords.map((document) =>
      toDashboardDocumentSummary(document, questionCountsByDocumentId, indexedChunkCountsByDocumentId)
    ),
    recentQuestions
  };
}

function toAgentChatMessageRole(role: string): AgentChatMessage["role"] {
  if (role === "user" || role === "assistant") {
    return role;
  }

  throw new AppError("Stored agent message has an invalid role.", "INTERNAL_ERROR", 500);
}

function qualityIssuesFromJson(value: Prisma.JsonValue): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string");
}

function toChecklistRunDetails(run: DocumentChecklistRunRecord): ChecklistRunDetails {
  return {
    id: run.id,
    documentId: run.documentId,
    templateId: run.template.id,
    templateKey: run.template.key,
    templateName: run.template.name,
    templateVersion: run.template.version,
    status: run.status,
    failureReason: run.failureReason,
    totalQuestions: run.totalQuestions,
    completedQuestions: run.completedQuestions,
    verifiedFindingCount: run.verifiedFindingCount,
    missingEvidenceCount: run.missingEvidenceCount,
    citationSupportRate: run.citationSupportRate,
    averageConfidence: run.averageConfidence,
    startedAt: run.startedAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
    failedAt: run.failedAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    findings: run.findings.map((finding) => ({
      id: finding.id,
      questionId: finding.question.id,
      questionKey: finding.question.key,
      questionLabel: finding.question.label,
      questionPrompt: finding.question.prompt,
      questionPosition: finding.question.position,
      status: finding.status,
      executionStatus: finding.executionStatus,
      riskLevel: finding.riskLevel,
      answer: finding.answer,
      rationale: finding.rationale,
      confidence: finding.confidence,
      citationQuoteVerified: finding.citationQuoteVerified,
      evidenceMissing: finding.evidenceMissing,
      qualityIssues: qualityIssuesFromJson(finding.qualityIssues),
      reviewerStatus: finding.reviewerStatus,
      reviewerNote: finding.reviewerNote,
      reviewedBy: finding.reviewedBy,
      reviewedAt: finding.reviewedAt?.toISOString() ?? null,
      createdAt: finding.createdAt.toISOString(),
      updatedAt: finding.updatedAt.toISOString(),
      citations: finding.citations.map((citation) => ({
        id: citation.id,
        chunkId: citation.chunkId,
        citationIndex: citation.citationIndex,
        quotedText: citation.quotedText,
        pageNumber: citation.pageNumber,
        section: citation.section,
        chunkPosition: citation.chunkPosition,
        relevanceScore: citation.relevanceScore,
        verified: citation.verified
      }))
    }))
  };
}

function toDocumentWorkspaceShellDetails(
  document: DocumentWorkspaceShellRecord,
  indexingProgress: DocumentIndexingProgress,
  workspaceLoaded: boolean
): DocumentDetails {
  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    rawText: null,
    contentLoaded: false,
    workspaceLoaded,
    pageCount: document.pageCount,
    failureReason: document.failureReason,
    extraction: document.extraction
      ? {
          type: document.extraction.type,
          fields: null,
          confidence: document.extraction.confidence,
          updatedAt: document.extraction.updatedAt.toISOString()
        }
      : null,
    artifacts: document.artifacts,
    chunkCount: indexingProgress.totalChunks,
    indexingProgress,
    processingState: buildDocumentProcessingState(document, indexingProgress),
    recentMessages: [],
    checklistRun: null
  };
}

export async function getOwnedDocumentDetails(documentId: string, userId: string): Promise<DocumentDetails> {
  const prisma = getPrisma();

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId,
      archivedAt: null
    },
    select: {
      id: true,
      fileName: true,
      displayName: true,
      description: true,
      mimeType: true,
      sizeBytes: true,
      documentType: true,
      status: true,
      processingRunId: true,
      rawText: true,
      pageCount: true,
      failureReason: true,
      processingStages: DOCUMENT_PROCESSING_STAGES_SELECT,
      createdAt: true,
      updatedAt: true,
      extraction: {
        select: {
          type: true,
          fields: true,
          confidence: true,
          updatedAt: true
        }
      },
      artifacts: {
        select: {
          id: true,
          type: true,
          currentVersionId: true
        },
        orderBy: { createdAt: "asc" }
      },
      _count: {
        select: {
          chunks: true
        }
      },
      conversations: {
        where: {
          userId
        },
        orderBy: {
          updatedAt: "desc"
        },
        take: 1,
        select: {
          messages: {
            where: {
              role: { in: ["user", "assistant"] }
            },
            orderBy: {
              createdAt: "desc"
            },
            take: 8,
            select: {
              id: true,
              role: true,
              content: true,
              createdAt: true,
              citations: {
                orderBy: {
                  citationIndex: "asc"
                },
                select: {
                  id: true,
                  chunkId: true,
                  citationIndex: true,
                  quotedText: true,
                  pageNumber: true,
                  section: true,
                  chunkPosition: true,
                  relevanceScore: true
                }
              }
            }
          }
        }
      },
      checklistRuns: {
        where: {
          userId
        },
        orderBy: {
          createdAt: "desc"
        },
        take: 1,
        select: DOCUMENT_CHECKLIST_RUN_SELECT
      }
    }
  });

  if (!document) {
    throw notFound("Document");
  }

  const indexingProgress = await getDocumentIndexingProgress(prisma, document, document.id, document._count.chunks);

  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    rawText: document.rawText,
    contentLoaded: true,
    workspaceLoaded: true,
    pageCount: document.pageCount,
    failureReason: document.failureReason,
    extraction: document.extraction
      ? {
          type: document.extraction.type,
          fields: document.extraction.fields,
          confidence: document.extraction.confidence,
          updatedAt: document.extraction.updatedAt.toISOString()
        }
      : null,
    artifacts: document.artifacts,
    chunkCount: indexingProgress.totalChunks,
    indexingProgress,
    processingState: buildDocumentProcessingState(document, indexingProgress),
    recentMessages:
      document.conversations[0]?.messages.slice().reverse().map((message) => ({
        id: message.id,
        role: toAgentChatMessageRole(message.role),
        content: message.content,
        createdAt: message.createdAt.toISOString(),
        citations: message.citations.map((citation) => ({
          id: citation.id,
          chunkId: citation.chunkId,
          citationIndex: citation.citationIndex,
          quotedText: citation.quotedText,
          pageNumber: citation.pageNumber,
          section: citation.section,
          chunkPosition: citation.chunkPosition,
          relevanceScore: citation.relevanceScore
        }))
      })) ?? [],
    checklistRun: document.checklistRuns[0] ? toChecklistRunDetails(document.checklistRuns[0]) : null
  };
}

export async function getOwnedDocumentWorkspaceShell(documentId: string, userId: string): Promise<DocumentDetails> {
  const prisma = getPrisma();

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId,
      archivedAt: null
    },
    select: DOCUMENT_WORKSPACE_SHELL_SELECT
  });

  if (!document) {
    throw notFound("Document");
  }

  const indexingProgress = await getDocumentIndexingProgress(prisma, document, document.id, document._count.chunks);

  return toDocumentWorkspaceShellDetails(document, indexingProgress, false);
}

export async function getOwnedDocumentWorkspaceSummary(documentId: string, userId: string): Promise<DocumentDetails> {
  const prisma = getPrisma();

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId,
      archivedAt: null
    },
    select: {
      id: true,
      fileName: true,
      displayName: true,
      description: true,
      mimeType: true,
      sizeBytes: true,
      documentType: true,
      status: true,
      processingRunId: true,
      pageCount: true,
      failureReason: true,
      processingStages: DOCUMENT_PROCESSING_STAGES_SELECT,
      createdAt: true,
      updatedAt: true,
      extraction: {
        select: {
          type: true,
          confidence: true,
          updatedAt: true
        }
      },
      artifacts: {
        select: {
          id: true,
          type: true,
          currentVersionId: true
        },
        orderBy: { createdAt: "asc" }
      },
      _count: {
        select: {
          chunks: true
        }
      },
      checklistRuns: {
        where: {
          userId
        },
        orderBy: {
          createdAt: "desc"
        },
        take: 1,
        select: DOCUMENT_CHECKLIST_RUN_SELECT
      }
    }
  });

  if (!document) {
    throw notFound("Document");
  }

  const indexingProgress = await getDocumentIndexingProgress(prisma, document, document.id, document._count.chunks);

  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    rawText: null,
    contentLoaded: false,
    workspaceLoaded: true,
    pageCount: document.pageCount,
    failureReason: document.failureReason,
    extraction: document.extraction
      ? {
          type: document.extraction.type,
          fields: null,
          confidence: document.extraction.confidence,
          updatedAt: document.extraction.updatedAt.toISOString()
        }
      : null,
    artifacts: document.artifacts,
    chunkCount: indexingProgress.totalChunks,
    indexingProgress,
    processingState: buildDocumentProcessingState(document, indexingProgress),
    recentMessages: [],
    checklistRun: document.checklistRuns[0] ? toChecklistRunDetails(document.checklistRuns[0]) : null
  };
}

export type DeletedDocument = Pick<Document, "id" | "userId" | "fileName" | "mimeType" | "sizeBytes" | "storagePath"> & {
  storageCleanupTaskId: string | null;
};

export type UpdatedDocument = Pick<Document, "id" | "userId" | "fileName" | "displayName" | "description" | "updatedAt">;

export type ArchivedDocument = Pick<Document, "id" | "userId" | "fileName" | "mimeType" | "sizeBytes" | "storagePath" | "archivedAt">;

export async function updateOwnedDocument(
  documentId: string,
  userId: string,
  input: Pick<UpdatedDocument, "displayName" | "description">
): Promise<UpdatedDocument> {
  const prisma = getPrisma();

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId,
      archivedAt: null
    },
    select: {
      id: true,
      userId: true
    }
  });

  if (!document) {
    throw notFound("Document");
  }

  assertDocumentOwnership(document, userId);

  return prisma.document.update({
    where: {
      id: documentId
    },
    data: {
      displayName: input.displayName,
      description: input.description
    },
    select: {
      id: true,
      userId: true,
      fileName: true,
      displayName: true,
      description: true,
      updatedAt: true
    }
  });
}

export async function archiveOwnedDocument(documentId: string, userId: string): Promise<ArchivedDocument> {
  const prisma = getPrisma();
  const archivedAt = new Date();

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId,
      archivedAt: null
    },
    select: {
      id: true,
      userId: true
    }
  });

  if (!document) {
    throw notFound("Document");
  }

  assertDocumentOwnership(document, userId);

  return prisma.document.update({
    where: {
      id: documentId
    },
    data: {
      archivedAt
    },
    select: {
      id: true,
      userId: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      storagePath: true,
      archivedAt: true
    }
  });
}

export async function deleteOwnedDocument(documentId: string, userId: string): Promise<DeletedDocument> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const document = await tx.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        userId: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        storagePath: true
      }
    });

    if (!document) {
      throw notFound("Document");
    }

    assertDocumentOwnership(document, userId);

    const storageCleanupTask = document.storagePath === "pending"
      ? null
      : await tx.storageCleanupTask.create({
          data: {
            userId,
            documentId: document.id,
            storagePath: document.storagePath
          },
          select: {
            id: true
          }
        });

    const deletion = await tx.document.deleteMany({
      where: {
        id: document.id,
        userId
      }
    });

    if (deletion.count !== 1) {
      throw new AppError("Document could not be deleted. Please retry.", "CONFLICT", 409);
    }

    return {
      ...document,
      storageCleanupTaskId: storageCleanupTask?.id ?? null
    };
  });
}

async function getDocumentAfterTransition(documentId: string): Promise<Document> {
  const prisma = getPrisma();

  const document = await prisma.document.findUnique({
    where: { id: documentId }
  });

  if (!document) {
    throw notFound("Document");
  }

  return document;
}

export async function claimDocumentForProcessing(input: {
  documentId: string;
  userId: string;
  processingRunId?: string;
}): Promise<ProcessingClaim | null> {
  const prisma = getPrisma();
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const staleProcessingCutoff = getStaleProcessingRunCutoff(now);
  const document = await prisma.document.findFirst({
    where: {
      id: input.documentId,
      userId: input.userId,
      archivedAt: null
    },
    include: {
      processingStages: DOCUMENT_PROCESSING_STAGES_SELECT
    }
  });

  const isRetryableStaleProcessingRun =
    document ? isRetryableStaleProcessingDocument(document, now) : false;

  if (!document || (!canStartProcessing(document.status) && !isRetryableStaleProcessingRun)) {
    return null;
  }

  const processingRunId = input.processingRunId ?? createDocumentProcessingRunId();
  const queueStartedAt = document.processingStages
    ?.find((stage) => stage.processingRunId === processingRunId && stage.stage === "QUEUED")
    ?.startedAt ?? null;
  const claimWhere: Prisma.DocumentWhereInput = isRetryableStaleProcessingRun
    ? {
        id: input.documentId,
        userId: input.userId,
        archivedAt: null,
        status: "PROCESSING",
        processingRunId: document.processingRunId,
        ...buildStaleProcessingClaimGuard(document, staleProcessingCutoff)
      }
    : {
        id: input.documentId,
        userId: input.userId,
        archivedAt: null,
        status: { in: [...PROCESSING_CLAIM_STATUSES] }
      };
  const claim = await prisma.document.updateMany({
    where: claimWhere,
    data: {
      status: "PROCESSING",
      failureReason: null,
      processingRunId
    }
  });

  if (claim.count !== 1) {
    return null;
  }

  const claimedDocument = await prisma.document.findFirst({
    where: {
      id: input.documentId,
      userId: input.userId,
      status: "PROCESSING",
      processingRunId,
      archivedAt: null
    }
  });

  if (!claimedDocument) {
    throw new AppError("Could not claim document for processing.", "PROCESSING_FAILED", 500);
  }

  return {
    document: claimedDocument,
    processingRunId,
    previousStatus: document.status,
    queueStartedAt,
    workerClaimedAt: now
  };
}

export async function getCurrentProcessingRunDocument(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
}): Promise<CurrentProcessingRunDocument | null> {
  const prisma = getPrisma();

  return prisma.document.findFirst({
    where: {
      id: input.documentId,
      userId: input.userId,
      status: "PROCESSING",
      processingRunId: input.processingRunId,
      archivedAt: null
    },
    select: {
      id: true,
      userId: true,
      documentType: true,
      pageCount: true,
      processingRunId: true,
      status: true,
      extraction: {
        select: {
          confidence: true
        }
      }
    }
  });
}

function buildDocumentMetadataExtractionRunWhere(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
}): Prisma.DocumentWhereInput {
  return {
    id: input.documentId,
    userId: input.userId,
    archivedAt: null,
    OR: [
      {
        status: "PROCESSING",
        processingRunId: input.processingRunId
      },
      {
        status: "EXTRACTED",
        processingStages: {
          some: {
            processingRunId: input.processingRunId,
            stage: "READY_FOR_CHECKLIST",
            status: { in: METADATA_EXTRACTION_READY_STAGE_STATUSES }
          }
        }
      }
    ]
  };
}

export async function getDocumentMetadataExtractionRun(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
}): Promise<DocumentMetadataExtractionRun | null> {
  const prisma = getPrisma();

  return prisma.document.findFirst({
    where: {
      ...buildDocumentMetadataExtractionRunWhere(input),
      processingStages: {
        some: {
          processingRunId: input.processingRunId,
          stage: "METADATA_EXTRACTION",
          status: { in: RECOVERABLE_METADATA_STAGE_STATUSES }
        }
      }
    },
    select: {
      id: true,
      userId: true,
      documentType: true,
      rawText: true,
      processingRunId: true,
      status: true
    }
  });
}

export async function touchProcessingRun(input: {
  documentId: string;
  processingRunId: string;
}): Promise<boolean> {
  const prisma = getPrisma();
  const update = await prisma.document.updateMany({
    where: {
      id: input.documentId,
      status: "PROCESSING",
      processingRunId: input.processingRunId,
      archivedAt: null
    },
    data: {
      updatedAt: new Date()
    }
  });

  return update.count === 1;
}

export async function listRecoverableDocumentProcessingRuns(
  batchSize?: number,
  now = new Date()
): Promise<RecoverableDocumentProcessingRun[]> {
  const prisma = getPrisma();
  const take = normalizeDocumentProcessingRecoveryBatchSize(batchSize);
  const staleProcessingCutoff = getStaleProcessingRunCutoff(now);
  const candidateScanTake = take * STALE_PROCESSING_RECOVERY_SCAN_MULTIPLIER;

  const candidates = await prisma.document.findMany({
    where: {
      archivedAt: null,
      storagePath: { not: "pending" },
      OR: [
        { status: "PENDING" },
        {
          status: "PROCESSING",
          processingRunId: { not: null },
          OR: [
            { updatedAt: { lt: staleProcessingCutoff } },
            {
              processingStages: {
                some: {
                  status: { in: RECOVERABLE_PROCESSING_STAGE_STATUSES },
                  ...buildStaleProcessingStageTimestampWhere(staleProcessingCutoff)
                }
              }
            }
          ]
        },
        {
          status: "EXTRACTED",
          processingStages: {
            some: {
              stage: "METADATA_EXTRACTION",
              status: { in: RECOVERABLE_METADATA_STAGE_STATUSES },
              ...buildStaleProcessingStageTimestampWhere(staleProcessingCutoff)
            }
          }
        }
      ]
    },
    select: {
      id: true,
      userId: true,
      status: true,
      processingRunId: true,
      updatedAt: true,
      processingStages: DOCUMENT_PROCESSING_STAGES_SELECT
    },
    orderBy: [
      { updatedAt: "asc" },
      { createdAt: "asc" }
    ],
    take: candidateScanTake
  });

  return candidates.filter((document) =>
    isRecoverablePendingProcessingDocument(document, now) ||
    isRetryableStaleProcessingDocument(document, now) ||
    isRecoverableExtractedMetadataDocument(document, now)
  ).slice(0, take);
}

export async function saveDocumentProcessingText(input: {
  documentId: string;
  processingRunId: string;
  rawText: string;
  pageCount: number | null;
  expectedChunkCount: number;
  replaceChunks: CurrentProcessingRunMutation;
}): Promise<Document | null> {
  const prisma = getPrisma();
  let didUpdateActiveRun = false;

  try {
    await prisma.$transaction(
      async (tx) => {
        const transition = await tx.document.updateMany({
          where: {
            id: input.documentId,
            status: "PROCESSING",
            processingRunId: input.processingRunId,
            archivedAt: null
          },
          data: {
            failureReason: null,
            rawText: input.rawText,
            pageCount: input.pageCount
          }
        });

        if (transition.count !== 1) {
          return;
        }

        didUpdateActiveRun = true;
        await input.replaceChunks(tx);
      },
      DOCUMENT_TEXT_SAVE_TRANSACTION_OPTIONS
    );
  } catch (error) {
    if (getSafePrismaErrorCode(error) === "P2028") {
      const recoveredDocument = await getDocumentWithPersistedProcessingText(prisma, input);
      if (recoveredDocument) {
        return recoveredDocument;
      }
    }

    throw error;
  }

  if (!didUpdateActiveRun) {
    return null;
  }

  return prisma.document.findUnique({
    where: { id: input.documentId }
  });
}

export async function saveDocumentProcessingExtraction(input: {
  documentId: string;
  processingRunId: string;
  documentType: Document["documentType"];
  extraction: {
    fields: ExtractionJsonObject;
    confidence: number;
  };
}): Promise<Document | null> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const transition = await tx.document.updateMany({
      where: {
        id: input.documentId,
        status: "PROCESSING",
        processingRunId: input.processingRunId,
        archivedAt: null
      },
      data: {
        documentType: input.documentType,
        failureReason: null
      }
    });

    if (transition.count !== 1) {
      return null;
    }

    await tx.extraction.upsert({
      where: { documentId: input.documentId },
      update: {
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      },
      create: {
        documentId: input.documentId,
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      }
    });

    return tx.document.findUnique({
      where: { id: input.documentId }
    });
  });
}

export async function saveDocumentMetadataExtraction(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
  documentType: Document["documentType"];
  extraction: {
    fields: ExtractionJsonObject;
    confidence: number;
  };
}): Promise<Document | null> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const transition = await tx.document.updateMany({
      where: buildDocumentMetadataExtractionRunWhere(input),
      data: {
        documentType: input.documentType,
        failureReason: null
      }
    });

    if (transition.count !== 1) {
      return null;
    }

    await tx.extraction.upsert({
      where: { documentId: input.documentId },
      update: {
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      },
      create: {
        documentId: input.documentId,
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      }
    });

    return tx.document.findUnique({
      where: { id: input.documentId }
    });
  });
}

export async function saveDocumentProcessingDocumentType(input: {
  documentId: string;
  processingRunId: string;
  documentType: Document["documentType"];
}): Promise<Document | null> {
  const prisma = getPrisma();

  const transition = await prisma.document.updateMany({
    where: {
      id: input.documentId,
      status: "PROCESSING",
      processingRunId: input.processingRunId,
      archivedAt: null
    },
    data: {
      documentType: input.documentType,
      failureReason: null
    }
  });

  if (transition.count !== 1) {
    return null;
  }

  return prisma.document.findUnique({
    where: { id: input.documentId }
  });
}

export async function saveDocumentMetadataExtractionDocumentType(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
  documentType: Document["documentType"];
}): Promise<Document | null> {
  const prisma = getPrisma();

  const transition = await prisma.document.updateMany({
    where: buildDocumentMetadataExtractionRunWhere(input),
    data: {
      documentType: input.documentType,
      failureReason: null
    }
  });

  if (transition.count !== 1) {
    return null;
  }

  return prisma.document.findUnique({
    where: { id: input.documentId }
  });
}

function getSafePrismaErrorCode(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }

  const code = error.code ?? error.errorCode;
  return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : null;
}

async function getDocumentWithPersistedProcessingText(
  prisma: PrismaClient,
  input: {
    documentId: string;
    processingRunId: string;
    rawText: string;
    pageCount: number | null;
    expectedChunkCount: number;
  }
): Promise<Document | null> {
  const document = await prisma.document.findFirst({
    where: {
      id: input.documentId,
      status: "PROCESSING",
      processingRunId: input.processingRunId,
      archivedAt: null,
      rawText: input.rawText,
      pageCount: input.pageCount
    }
  });

  if (!document) {
    return null;
  }

  const chunkCount = await prisma.documentChunk.count({
    where: {
      documentId: input.documentId
    }
  });

  return chunkCount === input.expectedChunkCount ? document : null;
}

export async function markDocumentExtracted(input: {
  documentId: string;
  processingRunId: string;
  rawText: string;
  documentType: Document["documentType"];
  pageCount: number | null;
  extraction: {
    fields: ExtractionJsonObject;
    confidence: number;
  };
  replaceChunks?: CurrentProcessingRunMutation;
}): Promise<Document | null> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const transition = await tx.document.updateMany({
      where: {
        id: input.documentId,
        status: "PROCESSING",
        processingRunId: input.processingRunId,
        archivedAt: null
      },
      data: {
        status: "EXTRACTED",
        documentType: input.documentType,
        failureReason: null,
        rawText: input.rawText,
        pageCount: input.pageCount,
        processingRunId: null
      }
    });

    if (transition.count !== 1) {
      return null;
    }

    await tx.extraction.upsert({
      where: { documentId: input.documentId },
      update: {
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      },
      create: {
        documentId: input.documentId,
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      }
    });

    await input.replaceChunks?.(tx);

    return tx.document.findUnique({
      where: { id: input.documentId }
    });
  });
}

export async function saveDocumentProcessingOutput(input: {
  documentId: string;
  processingRunId: string;
  rawText: string;
  documentType: Document["documentType"];
  pageCount: number | null;
  extraction: {
    fields: ExtractionJsonObject;
    confidence: number;
  };
  replaceChunks: CurrentProcessingRunMutation;
}): Promise<Document | null> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const transition = await tx.document.updateMany({
      where: {
        id: input.documentId,
        status: "PROCESSING",
        processingRunId: input.processingRunId,
        archivedAt: null
      },
      data: {
        documentType: input.documentType,
        failureReason: null,
        rawText: input.rawText,
        pageCount: input.pageCount
      }
    });

    if (transition.count !== 1) {
      return null;
    }

    await tx.extraction.upsert({
      where: { documentId: input.documentId },
      update: {
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      },
      create: {
        documentId: input.documentId,
        type: input.documentType,
        fields: input.extraction.fields,
        confidence: input.extraction.confidence
      }
    });

    await input.replaceChunks(tx);

    return tx.document.findUnique({
      where: { id: input.documentId }
    });
  });
}

export async function markProcessingRunExtracted(input: {
  documentId: string;
  processingRunId: string;
}): Promise<Document | null> {
  const prisma = getPrisma();

  const transition = await prisma.document.updateMany({
    where: {
      id: input.documentId,
      status: "PROCESSING",
      processingRunId: input.processingRunId,
      archivedAt: null
    },
    data: {
      status: "EXTRACTED",
      failureReason: null,
      processingRunId: null
    }
  });

  if (transition.count !== 1) {
    return null;
  }

  return getDocumentAfterTransition(input.documentId);
}

export async function markDocumentFailed(documentId: string, failureReason: string, storagePath?: string): Promise<Document> {
  const prisma = getPrisma();

  const transition = await prisma.document.updateMany({
    where: {
      id: documentId,
      status: { in: [...PROCESSING_CLAIM_STATUSES] }
    },
    data: {
      status: "FAILED",
      failureReason,
      processingRunId: null,
      ...(storagePath ? { storagePath } : {})
    }
  });

  if (transition.count !== 1) {
    const document = await prisma.document.findUnique({
      where: { id: documentId }
    });

    if (!document) {
      throw notFound("Document");
    }

    throw new AppError("This document can no longer be marked failed.", "CONFLICT", 409);
  }

  return getDocumentAfterTransition(documentId);
}

export async function markProcessingRunFailed(input: {
  documentId: string;
  processingRunId: string;
  failureReason: string;
}): Promise<Document | null> {
  const prisma = getPrisma();

  const transition = await prisma.document.updateMany({
    where: {
      id: input.documentId,
      status: "PROCESSING",
      processingRunId: input.processingRunId,
      archivedAt: null
    },
    data: {
      status: "FAILED",
      failureReason: input.failureReason,
      processingRunId: null
    }
  });

  if (transition.count !== 1) {
    return null;
  }

  return getDocumentAfterTransition(input.documentId);
}
