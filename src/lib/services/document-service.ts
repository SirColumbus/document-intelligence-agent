import { Buffer } from "buffer";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import type {
  ChecklistFindingExecutionStatus,
  ChecklistFindingStatus,
  ChecklistReviewerStatus,
  ChecklistRiskLevel,
  ChecklistRunStatus,
  Document,
  DocumentType,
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
  ChecklistFindingCitationsResponse,
  ChecklistFindingListItem,
  ChecklistFindingListResponse,
  ChecklistRunSummary,
  ChecklistRunDetails,
  DocumentDetails,
  DocumentIndexingProgress,
  DocumentProcessingStageDetails,
  DocumentProcessingStageMetrics,
  DocumentProcessingState,
  DocumentSummary,
  DocumentWorkspaceStatus,
  LatestChecklistRunSummaryResponse,
  LatestChecklistRunWorkspaceResponse,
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
const DEFAULT_CHECKLIST_FINDING_LIST_TAKE = 50;
const MAX_CHECKLIST_FINDING_LIST_TAKE = 100;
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
        name: true,
        isImplicit: true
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

const DOCUMENT_SUMMARY_BASE_SELECT = {
  id: true,
  fileName: true,
  displayName: true,
  description: true,
  documentType: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  failureReason: true,
  processingRunId: true,
  _count: {
    select: {
      artifacts: true
    }
  }
} as const satisfies Prisma.DocumentSelect;

type DocumentSummaryBaseRecord = Prisma.DocumentGetPayload<{
  select: typeof DOCUMENT_SUMMARY_BASE_SELECT;
}>;

const DOCUMENT_SUMMARY_PROJECT_MEMBERSHIP_BATCH_SELECT = {
  documentId: true,
  project: {
    select: {
      id: true,
      name: true,
      isImplicit: true
    }
  }
} as const satisfies Prisma.ProjectDocumentSelect;

const DOCUMENT_SUMMARY_PROCESSING_STAGE_BATCH_SELECT = {
  documentId: true,
  ...DOCUMENT_PROCESSING_STAGE_SELECT
} as const satisfies Prisma.DocumentProcessingStageSelect;

type DocumentSummaryProcessingStageBatchRecord = Prisma.DocumentProcessingStageGetPayload<{
  select: typeof DOCUMENT_SUMMARY_PROCESSING_STAGE_BATCH_SELECT;
}>;

const DOCUMENT_SUMMARY_SELECT = {
  ...DOCUMENT_SUMMARY_BASE_SELECT,
  projectMemberships: DOCUMENT_PROJECT_MEMBERSHIPS_SELECT,
  processingStages: DOCUMENT_PROCESSING_STAGES_SELECT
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
      updatedAt: true,
      failureReason: true,
      pageCount: true,
      processingRunId: true,
      processingStages: DOCUMENT_PROCESSING_STAGES_SELECT,
      _count: {
        select: {
          chunks: true
        }
      }
    }
  }
} as const satisfies Prisma.ProjectDocumentSelect;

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

type DocumentChecklistRunSummaryRow = {
  id: string;
  documentId: string;
  userId: string;
  status: string;
  failureReason: string | null;
  totalQuestions: number;
  completedQuestions: number;
  verifiedFindingCount: number;
  missingEvidenceCount: number;
  citationSupportRate: number | null;
  averageConfidence: number | null;
  startedAt: Date | string;
  completedAt: Date | string | null;
  failedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  templateId: string;
  templateKey: string;
  templateName: string;
  templateVersion: number;
  findingCount: bigint | number | string | null;
};

const DOCUMENT_CHECKLIST_FINDING_CITATION_SELECT = {
  id: true,
  chunkId: true,
  citationIndex: true,
  quotedText: true,
  pageNumber: true,
  section: true,
  chunkPosition: true,
  relevanceScore: true,
  verified: true
} as const satisfies Prisma.ChecklistFindingCitationSelect;

type DocumentChecklistFindingCitationRecord = Prisma.ChecklistFindingCitationGetPayload<{
  select: typeof DOCUMENT_CHECKLIST_FINDING_CITATION_SELECT;
}>;

type DocumentChecklistFindingListRow = {
  id: string;
  status: string;
  executionStatus: string;
  riskLevel: string;
  answer: string;
  rationale: string | null;
  confidence: number | null;
  citationQuoteVerified: boolean;
  evidenceMissing: boolean;
  qualityIssues: Prisma.JsonValue | null;
  reviewerStatus: string;
  reviewerNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  questionId: string;
  questionKey: string;
  questionLabel: string;
  questionPrompt: string;
  questionPosition: number;
  citationCount: bigint | number | string | null;
  verifiedCitationCount: bigint | number | string | null;
  primaryPageNumber: number | null;
  primarySection: string | null;
  primaryChunkPosition: number | null;
};

const DOCUMENT_WORKSPACE_SHELL_SELECT = {
  id: true,
  fileName: true,
  displayName: true,
  description: true,
  projectMemberships: DOCUMENT_PROJECT_MEMBERSHIPS_SELECT,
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

type ProjectDocumentSummaryBaseRow = {
  documentId: string;
  fileName: string;
  displayName: string;
  status: string;
  updatedAt: Date | string;
  failureReason: string | null;
  pageCount: number | null;
  processingRunId: string | null;
  chunkCount: bigint | number | string | null;
  indexedChunkCount: bigint | number | string | null;
  processingStages: unknown;
};

type ProjectDocumentProcessingStageRow = {
  documentId: string;
  processingRunId: string;
  stage: string;
  status: string;
  metrics: Prisma.JsonValue | null;
  failureReason: string | null;
  startedAt: Date | string | null;
  completedAt: Date | string | null;
  failedAt: Date | string | null;
  heartbeatAt: Date | string | null;
  updatedAt: Date | string;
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

type ProjectDocumentListSource = {
  document: DocumentProcessingStateSource & {
    id: string;
    fileName: string;
    displayName: string;
    status: DocumentStatus;
    updatedAt: Date;
    _count: {
      chunks: number;
    };
  };
};

export type ProcessingClaim = {
  document: Document;
  processingRunId: string;
  previousStatus: DocumentStatus;
  previousFailureReason: string | null;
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
  after?: string | null;
  before?: string | null;
  skip?: number;
  take?: number;
  includeTotalCount?: boolean;
};

export type DocumentSummaryList = {
  documents: DocumentSummary[];
  totalCount: number;
  hasNextPage: boolean;
  totalCountExact: boolean;
  hasPreviousPage?: boolean;
  nextCursor?: string | null;
  previousCursor?: string | null;
};

type DocumentTableSummaryRow = {
  id: string;
  fileName: string;
  displayName: string;
  description: string | null;
  documentType: DocumentType;
  status: DocumentStatus;
  createdAt: Date;
  updatedAt: Date;
  failureReason: string | null;
  processingRunId: string | null;
  projectId: string | null;
  projectName: string | null;
  projectIsImplicit: boolean | null;
};

type DocumentListCursor = {
  createdAt: Date;
  id: string;
};

type DocumentListCursorFilter = {
  direction: "after" | "before";
  cursor: DocumentListCursor;
};

export type ProjectDocumentListItem = {
  id: string;
  fileName: string;
  displayName: string;
  status: DocumentStatus;
  processingState: DocumentProcessingState;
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

function toProjectDocumentListItem(
  membership: ProjectDocumentListSource,
  indexedChunkCountsByDocumentId: ReadonlyMap<string, number>
): ProjectDocumentListItem {
  const indexedChunkCount = indexedChunkCountsByDocumentId.get(membership.document.id) ?? 0;
  const processingState = buildDocumentProcessingState(membership.document, {
    totalChunks: membership.document._count.chunks,
    indexedChunks: Math.min(Math.max(indexedChunkCount, 0), membership.document._count.chunks)
  });

  return {
    id: membership.document.id,
    fileName: membership.document.fileName,
    displayName: membership.document.displayName,
    status: membership.document.status,
    processingState,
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

function normalizeChecklistFindingListTake(take: number | undefined): number {
  if (typeof take !== "number" || !Number.isFinite(take)) {
    return DEFAULT_CHECKLIST_FINDING_LIST_TAKE;
  }

  return Math.min(Math.max(Math.trunc(take), 1), MAX_CHECKLIST_FINDING_LIST_TAKE);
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

const DOCUMENT_STATUS_VALUES = ["PENDING", "PROCESSING", "EXTRACTED", "FAILED"] as const satisfies readonly DocumentStatus[];
const DOCUMENT_PROCESSING_STAGE_STATUS_VALUES = ["PENDING", "RUNNING", "COMPLETED", "FAILED", "SKIPPED"] as const satisfies readonly DocumentProcessingStageStatus[];
const CHECKLIST_RUN_STATUS_VALUES = ["RUNNING", "COMPLETED", "FAILED"] as const satisfies readonly ChecklistRunStatus[];
const CHECKLIST_FINDING_STATUS_VALUES = ["FOUND", "AT_RISK", "NEEDS_REVIEW", "NOT_FOUND"] as const satisfies readonly ChecklistFindingStatus[];
const CHECKLIST_FINDING_EXECUTION_STATUS_VALUES = ["COMPLETED", "FAILED"] as const satisfies readonly ChecklistFindingExecutionStatus[];
const CHECKLIST_RISK_LEVEL_VALUES = ["NONE", "LOW", "MEDIUM", "HIGH", "UNKNOWN"] as const satisfies readonly ChecklistRiskLevel[];
const CHECKLIST_REVIEWER_STATUS_VALUES = ["PENDING", "APPROVED", "REJECTED", "NEEDS_REVIEW"] as const satisfies readonly ChecklistReviewerStatus[];

function normalizeSqlDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new Error("Database returned an invalid timestamp.");
  }

  return date;
}

function normalizeNullableSqlDate(value: Date | string | null): Date | null {
  return value === null ? null : normalizeSqlDate(value);
}

function normalizeDocumentStatus(value: string): DocumentStatus {
  if (DOCUMENT_STATUS_VALUES.includes(value as DocumentStatus)) {
    return value as DocumentStatus;
  }

  throw new Error("Database returned an invalid document status.");
}

function normalizeDocumentProcessingStageType(value: string): DocumentProcessingStageType {
  if (PROCESSING_STAGE_ORDER.includes(value as DocumentProcessingStageType)) {
    return value as DocumentProcessingStageType;
  }

  throw new Error("Database returned an invalid document processing stage.");
}

function normalizeDocumentProcessingStageStatus(value: string): DocumentProcessingStageStatus {
  if (DOCUMENT_PROCESSING_STAGE_STATUS_VALUES.includes(value as DocumentProcessingStageStatus)) {
    return value as DocumentProcessingStageStatus;
  }

  throw new Error("Database returned an invalid document processing stage status.");
}

function normalizeChecklistRunStatus(value: string): ChecklistRunStatus {
  if (CHECKLIST_RUN_STATUS_VALUES.includes(value as ChecklistRunStatus)) {
    return value as ChecklistRunStatus;
  }

  throw new Error("Database returned an invalid checklist run status.");
}

function normalizeChecklistFindingStatus(value: string): ChecklistFindingStatus {
  if (CHECKLIST_FINDING_STATUS_VALUES.includes(value as ChecklistFindingStatus)) {
    return value as ChecklistFindingStatus;
  }

  throw new Error("Database returned an invalid checklist finding status.");
}

function normalizeChecklistFindingExecutionStatus(value: string): ChecklistFindingExecutionStatus {
  if (CHECKLIST_FINDING_EXECUTION_STATUS_VALUES.includes(value as ChecklistFindingExecutionStatus)) {
    return value as ChecklistFindingExecutionStatus;
  }

  throw new Error("Database returned an invalid checklist finding execution status.");
}

function normalizeChecklistRiskLevel(value: string): ChecklistRiskLevel {
  if (CHECKLIST_RISK_LEVEL_VALUES.includes(value as ChecklistRiskLevel)) {
    return value as ChecklistRiskLevel;
  }

  throw new Error("Database returned an invalid checklist risk level.");
}

function normalizeChecklistReviewerStatus(value: string): ChecklistReviewerStatus {
  if (CHECKLIST_REVIEWER_STATUS_VALUES.includes(value as ChecklistReviewerStatus)) {
    return value as ChecklistReviewerStatus;
  }

  throw new Error("Database returned an invalid checklist reviewer status.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isJsonValue(value: unknown): value is Prisma.JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }

  if (isRecord(value)) {
    return Object.values(value).every(isJsonValue);
  }

  return false;
}

function readRequiredStringProperty(value: Record<string, unknown>, key: string): string {
  const property = value[key];
  if (typeof property !== "string" || property.trim().length === 0) {
    throw new Error("Database returned an invalid document processing stage payload.");
  }

  return property;
}

function readNullableStringProperty(value: Record<string, unknown>, key: string): string | null {
  const property = value[key];
  if (property === null || property === undefined) {
    return null;
  }

  if (typeof property !== "string") {
    throw new Error("Database returned an invalid document processing stage payload.");
  }

  return property;
}

function readRequiredDateProperty(value: Record<string, unknown>, key: string): Date | string {
  const property = value[key];
  if (!(property instanceof Date) && typeof property !== "string") {
    throw new Error("Database returned an invalid document processing stage timestamp.");
  }

  return property;
}

function readNullableDateProperty(value: Record<string, unknown>, key: string): Date | string | null {
  const property = value[key];
  if (property === null || property === undefined) {
    return null;
  }

  if (!(property instanceof Date) && typeof property !== "string") {
    throw new Error("Database returned an invalid document processing stage timestamp.");
  }

  return property;
}

function readNullableJsonProperty(value: Record<string, unknown>, key: string): Prisma.JsonValue | null {
  const property = value[key];
  if (property === undefined) {
    return null;
  }

  if (!isJsonValue(property)) {
    throw new Error("Database returned an invalid document processing stage metrics payload.");
  }

  return property;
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
  totalChunks: number,
  options: { allowIndexedChunkCountFallback?: boolean } = {}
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

  if (options.allowIndexedChunkCountFallback === false) {
    return {
      totalChunks,
      indexedChunks: document.status === "EXTRACTED" ? totalChunks : 0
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

function isDocumentListCursorPayload(value: unknown): value is { v: 1; createdAt: string; id: string } {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const payload = value as Record<string, unknown>;
  return payload.v === 1 && typeof payload.createdAt === "string" && typeof payload.id === "string" && payload.id.length > 0;
}

function encodeDocumentListCursor(row: Pick<DocumentTableSummaryRow, "createdAt" | "id">): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      createdAt: row.createdAt.toISOString(),
      id: row.id
    }),
    "utf8"
  ).toString("base64url");
}

function decodeDocumentListCursor(value: string | null | undefined): DocumentListCursor | null {
  const cursor = value?.trim();
  if (!cursor) {
    return null;
  }

  try {
    const payload: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!isDocumentListCursorPayload(payload)) {
      return null;
    }

    const createdAt = new Date(payload.createdAt);
    if (Number.isNaN(createdAt.getTime())) {
      return null;
    }

    return {
      createdAt,
      id: payload.id
    };
  } catch {
    return null;
  }
}

function getDocumentListCursorFilter(filters: DocumentListFilters): DocumentListCursorFilter | null {
  const before = decodeDocumentListCursor(filters.before);
  if (before) {
    return {
      direction: "before",
      cursor: before
    };
  }

  const after = decodeDocumentListCursor(filters.after);
  if (after) {
    return {
      direction: "after",
      cursor: after
    };
  }

  return null;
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

function documentTableSearchVectorSql(): Prisma.Sql {
  return Prisma.sql`
    setweight(to_tsvector('simple', coalesce(d."displayName", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(d."fileName", '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(d.description, '')), 'C')
  `;
}

function buildDocumentTableSearchTsQuery(query: string): string | null {
  const terms = query
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.slice(0, 8);

  if (!terms || terms.length === 0) {
    return null;
  }

  return terms.map((term) => `${term}:*`).join(" & ");
}

function buildDocumentTableSummaryWhereSql(
  userId: string,
  filters: DocumentListFilters,
  cursorFilter: DocumentListCursorFilter | null
): Prisma.Sql {
  const query = filters.query?.trim();
  const clauses: Prisma.Sql[] = [
    Prisma.sql`d."userId" = ${userId}`,
    Prisma.sql`d."archivedAt" IS NULL`
  ];

  if (query) {
    const searchTsQuery = buildDocumentTableSearchTsQuery(query);
    clauses.push(
      searchTsQuery
        ? Prisma.sql`(
            d.id = ${query}
            OR (${documentTableSearchVectorSql()}) @@ to_tsquery('simple', ${searchTsQuery})
          )`
        : Prisma.sql`d.id = ${query}`
    );
  }

  if (cursorFilter?.direction === "after") {
    clauses.push(Prisma.sql`(d."createdAt", d.id) < (${cursorFilter.cursor.createdAt}, ${cursorFilter.cursor.id})`);
  }

  if (cursorFilter?.direction === "before") {
    clauses.push(Prisma.sql`(d."createdAt", d.id) > (${cursorFilter.cursor.createdAt}, ${cursorFilter.cursor.id})`);
  }

  if (filters.createdFrom) {
    clauses.push(Prisma.sql`d."createdAt" >= ${filters.createdFrom}`);
  }

  if (filters.projectId) {
    clauses.push(Prisma.sql`EXISTS (
      SELECT 1
      FROM "ProjectDocument" filter_pd
      JOIN "Project" filter_project ON filter_project.id = filter_pd."projectId"
      WHERE filter_pd."documentId" = d.id
        AND filter_pd."userId" = ${userId}
        AND filter_pd."projectId" = ${filters.projectId}
        AND filter_project."userId" = ${userId}
        AND filter_project."archivedAt" IS NULL
    )`);
  }

  if (filters.status) {
    clauses.push(Prisma.sql`d.status = CAST(${filters.status} AS "DocumentStatus")`);
  }

  return Prisma.sql`WHERE ${Prisma.join(clauses, " AND ")}`;
}

function groupDocumentProcessingStagesByDocumentId(
  stages: DocumentSummaryProcessingStageBatchRecord[]
): Map<string, DocumentSummaryRecord["processingStages"]> {
  const stagesByDocumentId = new Map<string, DocumentSummaryRecord["processingStages"]>();
  const stageLimit = PROCESSING_STAGE_ORDER.length * 2;

  for (const { documentId, ...stage } of stages) {
    const existingStages = stagesByDocumentId.get(documentId) ?? [];
    if (existingStages.length >= stageLimit) {
      continue;
    }

    if (existingStages.length === 0) {
      stagesByDocumentId.set(documentId, existingStages);
    }

    existingStages.push(stage);
  }

  return stagesByDocumentId;
}

async function getDocumentSummaryProcessingStages(
  documentIds: string[]
): Promise<Map<string, DocumentSummaryRecord["processingStages"]>> {
  if (documentIds.length === 0) {
    return new Map();
  }

  const prisma = getPrisma();
  const stages = await prisma.documentProcessingStage.findMany({
    where: {
      documentId: {
        in: documentIds
      }
    },
    select: DOCUMENT_SUMMARY_PROCESSING_STAGE_BATCH_SELECT,
    orderBy: [
      { documentId: "asc" },
      { updatedAt: "desc" },
      { createdAt: "desc" }
    ]
  });

  return groupDocumentProcessingStagesByDocumentId(stages);
}

function countByStatus(counts: readonly DocumentStatusCount[], status: DocumentStatus): number {
  const count = counts.find((item) => item.status === status)?._count;
  if (!count || count === true) {
    return 0;
  }

  return count._all ?? 0;
}

async function attachDocumentSummaryRelations(
  documents: DocumentSummaryBaseRecord[],
  userId: string
): Promise<DocumentSummaryRecord[]> {
  if (documents.length === 0) {
    return [];
  }

  const prisma = getPrisma();
  const documentIds = documents.map((document) => document.id);
  const processingStageDocumentIds = documents
    .filter((document) => document.status !== "EXTRACTED" || document.processingRunId !== null)
    .map((document) => document.id);
  const [memberships, stages] = await Promise.all([
    prisma.projectDocument.findMany({
      where: {
        userId,
        documentId: {
          in: documentIds
        },
        project: {
          userId,
          archivedAt: null
        }
      },
      select: DOCUMENT_SUMMARY_PROJECT_MEMBERSHIP_BATCH_SELECT,
      orderBy: [
        { documentId: "asc" },
        { createdAt: "desc" }
      ]
    }),
    processingStageDocumentIds.length > 0
      ? prisma.documentProcessingStage.findMany({
          where: {
            documentId: {
              in: processingStageDocumentIds
            }
          },
          select: DOCUMENT_SUMMARY_PROCESSING_STAGE_BATCH_SELECT,
          orderBy: [
            { documentId: "asc" },
            { updatedAt: "desc" },
            { createdAt: "desc" }
          ]
        })
      : Promise.resolve([] satisfies DocumentSummaryProcessingStageBatchRecord[])
  ]);
  const projectMembershipsByDocumentId = new Map<string, DocumentSummaryRecord["projectMemberships"]>();
  const processingStagesByDocumentId = groupDocumentProcessingStagesByDocumentId(stages);

  for (const membership of memberships) {
    if (projectMembershipsByDocumentId.has(membership.documentId)) {
      continue;
    }

    projectMembershipsByDocumentId.set(membership.documentId, [{ project: membership.project }]);
  }

  return documents.map((document) => ({
    ...document,
    projectMemberships: projectMembershipsByDocumentId.get(document.id) ?? [],
    processingStages: processingStagesByDocumentId.get(document.id) ?? []
  }));
}

export async function listDocumentTableSummariesForUser(
  userId: string,
  filters: DocumentListFilters = {}
): Promise<DocumentSummaryList> {
  const prisma = getPrisma();
  const take = normalizeListTake(filters.take);
  const cursorFilter = getDocumentListCursorFilter(filters);
  const whereSql = buildDocumentTableSummaryWhereSql(userId, filters, cursorFilter);
  const orderDirectionSql = cursorFilter?.direction === "before" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const rows = await prisma.$queryRaw<DocumentTableSummaryRow[]>`
    SELECT
      d.id,
      d."fileName",
      d."displayName",
      d.description,
      d."documentType",
      d.status,
      d."createdAt",
      d."updatedAt",
      d."failureReason",
      d."processingRunId",
      latest_project.id AS "projectId",
      latest_project.name AS "projectName",
      latest_project."isImplicit" AS "projectIsImplicit"
    FROM "Document" d
    LEFT JOIN LATERAL (
      SELECT p.id, p.name, p."isImplicit"
      FROM "ProjectDocument" pd
      JOIN "Project" p ON p.id = pd."projectId"
      WHERE pd."documentId" = d.id
        AND pd."userId" = ${userId}
        AND p."userId" = ${userId}
        AND p."archivedAt" IS NULL
      ORDER BY pd."createdAt" DESC
      LIMIT 1
    ) latest_project ON TRUE
    ${whereSql}
    ORDER BY d."createdAt" ${orderDirectionSql}, d.id ${orderDirectionSql}
    LIMIT ${take + 1}
  `;
  const hasExtraRow = rows.length > take;
  const visibleRows =
    cursorFilter?.direction === "before" ? rows.slice(0, take).reverse() : rows.slice(0, take);
  const firstVisibleRow = visibleRows[0] ?? null;
  const lastVisibleRow = visibleRows[visibleRows.length - 1] ?? null;
  const hasPreviousPage =
    cursorFilter?.direction === "before" ? hasExtraRow : cursorFilter?.direction === "after" && visibleRows.length > 0;
  const hasNextPage = cursorFilter?.direction === "before" ? visibleRows.length > 0 : hasExtraRow;
  const processingStageDocumentIds = visibleRows
    .filter((document) => document.status !== "EXTRACTED" || document.processingRunId !== null)
    .map((document) => document.id);
  const processingStagesByDocumentId = await getDocumentSummaryProcessingStages(processingStageDocumentIds);
  const documents = visibleRows.map((row) =>
    toDocumentSummary({
      id: row.id,
      fileName: row.fileName,
      displayName: row.displayName,
      description: row.description,
      documentType: row.documentType,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      failureReason: row.failureReason,
      processingRunId: row.processingRunId,
      _count: {
        artifacts: 0
      },
      projectMemberships:
        row.projectId && row.projectName
          ? [
              {
                project: {
                  id: row.projectId,
                  name: row.projectName,
                  isImplicit: row.projectIsImplicit ?? false
                }
              }
            ]
          : [],
      processingStages: processingStagesByDocumentId.get(row.id) ?? []
    })
  );

  return {
    documents,
    totalCount: documents.length + (hasNextPage ? 1 : 0),
    hasPreviousPage,
    hasNextPage,
    totalCountExact: !hasPreviousPage && !hasNextPage,
    previousCursor: hasPreviousPage && firstVisibleRow ? encodeDocumentListCursor(firstVisibleRow) : null,
    nextCursor: hasNextPage && lastVisibleRow ? encodeDocumentListCursor(lastVisibleRow) : null
  };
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
      select: DOCUMENT_SUMMARY_BASE_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take: take + 1
    });
    const hasNextPage = records.length > take;
    const visibleRecords = records.slice(0, take);
    const summaryRecords = await attachDocumentSummaryRelations(visibleRecords, userId);
    const documents = summaryRecords.map(toDocumentSummary);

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
      select: DOCUMENT_SUMMARY_BASE_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take
    }),
    prisma.document.count({ where })
  ]);
  const summaryRecords = await attachDocumentSummaryRelations(documents, userId);
  const summaries = summaryRecords.map(toDocumentSummary);
  const hasNextPage = skip + documents.length < totalCount;

  return {
    documents: summaries,
    totalCount,
    hasNextPage,
    totalCountExact: true
  };
}

function toProjectDocumentProcessingStage(row: ProjectDocumentProcessingStageRow): DocumentProcessingStageRecord {
  return {
    processingRunId: row.processingRunId,
    stage: normalizeDocumentProcessingStageType(row.stage),
    status: normalizeDocumentProcessingStageStatus(row.status),
    metrics: row.metrics,
    failureReason: row.failureReason,
    startedAt: normalizeNullableSqlDate(row.startedAt),
    completedAt: normalizeNullableSqlDate(row.completedAt),
    failedAt: normalizeNullableSqlDate(row.failedAt),
    heartbeatAt: normalizeNullableSqlDate(row.heartbeatAt),
    updatedAt: normalizeSqlDate(row.updatedAt)
  };
}

function toProjectDocumentProcessingStageRow(documentId: string, value: unknown): ProjectDocumentProcessingStageRow {
  if (!isRecord(value)) {
    throw new Error("Database returned an invalid document processing stage payload.");
  }

  return {
    documentId,
    processingRunId: readRequiredStringProperty(value, "processingRunId"),
    stage: readRequiredStringProperty(value, "stage"),
    status: readRequiredStringProperty(value, "status"),
    metrics: readNullableJsonProperty(value, "metrics"),
    failureReason: readNullableStringProperty(value, "failureReason"),
    startedAt: readNullableDateProperty(value, "startedAt"),
    completedAt: readNullableDateProperty(value, "completedAt"),
    failedAt: readNullableDateProperty(value, "failedAt"),
    heartbeatAt: readNullableDateProperty(value, "heartbeatAt"),
    updatedAt: readRequiredDateProperty(value, "updatedAt")
  };
}

function readProjectDocumentProcessingStages(row: ProjectDocumentSummaryBaseRow): DocumentProcessingStageRecord[] {
  if (!Array.isArray(row.processingStages)) {
    throw new Error("Database returned an invalid document processing stage list.");
  }

  return row.processingStages.map((stage) => toProjectDocumentProcessingStage(toProjectDocumentProcessingStageRow(row.documentId, stage)));
}

function toProjectDocumentListSource(row: ProjectDocumentSummaryBaseRow): ProjectDocumentListSource {
  return {
    document: {
      id: row.documentId,
      fileName: row.fileName,
      displayName: row.displayName,
      status: normalizeDocumentStatus(row.status),
      failureReason: row.failureReason,
      pageCount: row.pageCount,
      processingRunId: row.processingRunId,
      processingStages: readProjectDocumentProcessingStages(row),
      updatedAt: normalizeSqlDate(row.updatedAt),
      _count: {
        chunks: normalizeDatabaseCount(row.chunkCount)
      }
    }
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
    const rows = await prisma.$queryRaw<ProjectDocumentSummaryBaseRow[]>`
      SELECT
        d."id" AS "documentId",
        d."fileName",
        d."displayName",
        d."status"::text AS "status",
        d."updatedAt",
        d."failureReason",
        d."pageCount",
        d."processingRunId",
        COALESCE(chunk_counts."chunkCount", 0) AS "chunkCount",
        COALESCE(chunk_counts."indexedChunkCount", 0) AS "indexedChunkCount",
        COALESCE(stage_rows."processingStages", '[]'::jsonb) AS "processingStages"
      FROM "ProjectDocument" pd
      INNER JOIN "Project" p
        ON p."id" = pd."projectId"
        AND p."userId" = ${userId}
        AND p."isImplicit" = false
        AND p."archivedAt" IS NULL
      INNER JOIN "Document" d
        ON d."id" = pd."documentId"
        AND d."userId" = ${userId}
        AND d."archivedAt" IS NULL
      LEFT JOIN LATERAL (
        SELECT
          count(*) AS "chunkCount",
          count(*) FILTER (WHERE dc."embedding" IS NOT NULL) AS "indexedChunkCount"
        FROM "DocumentChunk" dc
        WHERE dc."documentId" = d."id"
      ) chunk_counts ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(
          jsonb_build_object(
            'processingRunId', ranked_stages."processingRunId",
            'stage', ranked_stages."stage"::text,
            'status', ranked_stages."status"::text,
            'metrics', ranked_stages."metrics",
            'failureReason', ranked_stages."failureReason",
            'startedAt', ranked_stages."startedAt",
            'completedAt', ranked_stages."completedAt",
            'failedAt', ranked_stages."failedAt",
            'heartbeatAt', ranked_stages."heartbeatAt",
            'updatedAt', ranked_stages."updatedAt"
          )
          ORDER BY ranked_stages."updatedAt" DESC, ranked_stages."createdAt" DESC
        ) AS "processingStages"
        FROM (
          SELECT
            dps."processingRunId",
            dps."stage",
            dps."status",
            dps."metrics",
            dps."failureReason",
            dps."startedAt",
            dps."completedAt",
            dps."failedAt",
            dps."heartbeatAt",
            dps."updatedAt",
            dps."createdAt"
          FROM "DocumentProcessingStage" dps
          WHERE dps."documentId" = d."id"
          ORDER BY dps."updatedAt" DESC, dps."createdAt" DESC
          LIMIT ${PROCESSING_STAGE_ORDER.length * 2}
        ) ranked_stages
      ) stage_rows ON true
      WHERE pd."userId" = ${userId}
        AND pd."projectId" = ${projectId}
      ORDER BY pd."createdAt" DESC
      OFFSET ${skip}
      LIMIT ${take + 1}
    `;
    const hasNextPage = rows.length > take;
    const visibleRows = rows.slice(0, take);
    const indexedChunkCountsByDocumentId = new Map(
      visibleRows.map((row) => [row.documentId, normalizeDatabaseCount(row.indexedChunkCount)] as const)
    );
    const documents = visibleRows.map((row) =>
      toProjectDocumentListItem(toProjectDocumentListSource(row), indexedChunkCountsByDocumentId)
    );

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

  const indexedChunkCountsByDocumentId = await getDashboardIndexedChunkCountsForDocuments(
    documents.map((membership) => membership.document.id)
  );

  return {
    documents: documents.map((membership) => toProjectDocumentListItem(membership, indexedChunkCountsByDocumentId)),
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

function toChecklistRunSummaryFromRow(run: DocumentChecklistRunSummaryRow): ChecklistRunSummary {
  return {
    id: run.id,
    documentId: run.documentId,
    templateId: run.templateId,
    templateKey: run.templateKey,
    templateName: run.templateName,
    templateVersion: run.templateVersion,
    status: normalizeChecklistRunStatus(run.status),
    failureReason: run.failureReason,
    totalQuestions: run.totalQuestions,
    completedQuestions: run.completedQuestions,
    verifiedFindingCount: run.verifiedFindingCount,
    missingEvidenceCount: run.missingEvidenceCount,
    citationSupportRate: run.citationSupportRate,
    averageConfidence: run.averageConfidence,
    startedAt: normalizeSqlDate(run.startedAt).toISOString(),
    completedAt: normalizeNullableSqlDate(run.completedAt)?.toISOString() ?? null,
    failedAt: normalizeNullableSqlDate(run.failedAt)?.toISOString() ?? null,
    createdAt: normalizeSqlDate(run.createdAt).toISOString(),
    updatedAt: normalizeSqlDate(run.updatedAt).toISOString(),
    findingCount: normalizeDatabaseCount(run.findingCount)
  };
}

function toChecklistFindingPrimaryCitation(
  finding: DocumentChecklistFindingListRow
): ChecklistFindingListItem["primaryCitation"] {
  const hasPrimaryCitation =
    finding.primaryPageNumber !== null ||
    finding.primarySection !== null ||
    finding.primaryChunkPosition !== null;

  if (!hasPrimaryCitation) {
    return null;
  }

  if (finding.primaryChunkPosition === null) {
    throw new Error("Database returned an invalid checklist citation preview.");
  }

  return {
    pageNumber: finding.primaryPageNumber,
    section: finding.primarySection,
    chunkPosition: finding.primaryChunkPosition
  };
}

function toChecklistFindingListItemFromRow(finding: DocumentChecklistFindingListRow): ChecklistFindingListItem {
  return {
    id: finding.id,
    questionId: finding.questionId,
    questionKey: finding.questionKey,
    questionLabel: finding.questionLabel,
    questionPrompt: finding.questionPrompt,
    questionPosition: finding.questionPosition,
    status: normalizeChecklistFindingStatus(finding.status),
    executionStatus: normalizeChecklistFindingExecutionStatus(finding.executionStatus),
    riskLevel: normalizeChecklistRiskLevel(finding.riskLevel),
    answer: finding.answer,
    rationale: finding.rationale,
    confidence: finding.confidence,
    citationQuoteVerified: finding.citationQuoteVerified,
    evidenceMissing: finding.evidenceMissing,
    qualityIssues: qualityIssuesFromJson(finding.qualityIssues ?? []),
    reviewerStatus: normalizeChecklistReviewerStatus(finding.reviewerStatus),
    reviewerNote: finding.reviewerNote,
    reviewedBy: finding.reviewedBy,
    reviewedAt: normalizeNullableSqlDate(finding.reviewedAt)?.toISOString() ?? null,
    createdAt: normalizeSqlDate(finding.createdAt).toISOString(),
    updatedAt: normalizeSqlDate(finding.updatedAt).toISOString(),
    citationCount: normalizeDatabaseCount(finding.citationCount),
    verifiedCitationCount: normalizeDatabaseCount(finding.verifiedCitationCount),
    primaryCitation: toChecklistFindingPrimaryCitation(finding)
  };
}

function toChecklistFindingCitation(citation: DocumentChecklistFindingCitationRecord): ChecklistFindingCitationsResponse["citations"][number] {
  return {
    id: citation.id,
    chunkId: citation.chunkId,
    citationIndex: citation.citationIndex,
    quotedText: citation.quotedText,
    pageNumber: citation.pageNumber,
    section: citation.section,
    chunkPosition: citation.chunkPosition,
    relevanceScore: citation.relevanceScore,
    verified: citation.verified
  };
}

function toDocumentWorkspaceStatus(document: DocumentDetails): DocumentWorkspaceStatus {
  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    project: document.project,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.uploadDate,
    updatedAt: document.updatedAt,
    contentLoaded: document.contentLoaded,
    workspaceLoaded: true,
    pageCount: document.pageCount,
    failureReason: document.failureReason,
    extraction: document.extraction,
    artifacts: document.artifacts,
    chunkCount: document.chunkCount,
    indexingProgress: document.indexingProgress,
    processingState: document.processingState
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
    project: getDocumentProjectReference(document),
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
      projectMemberships: DOCUMENT_PROJECT_MEMBERSHIPS_SELECT,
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
    project: getDocumentProjectReference(document),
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

export async function getOwnedDocumentWorkspaceShell(
  documentId: string,
  userId: string,
  options: { allowIndexedChunkCountFallback?: boolean } = {}
): Promise<DocumentDetails> {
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

  const indexingProgress = await getDocumentIndexingProgress(prisma, document, document.id, document._count.chunks, {
    allowIndexedChunkCountFallback: options.allowIndexedChunkCountFallback
  });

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
    select: DOCUMENT_WORKSPACE_SHELL_SELECT
  });

  if (!document) {
    throw notFound("Document");
  }

  const indexingProgress = await getDocumentIndexingProgress(prisma, document, document.id, document._count.chunks, {
    allowIndexedChunkCountFallback: false
  });

  return toDocumentWorkspaceShellDetails(document, indexingProgress, true);
}

export async function getOwnedDocumentProcessingStatus(documentId: string, userId: string): Promise<DocumentWorkspaceStatus> {
  const document = await getOwnedDocumentWorkspaceShell(documentId, userId);

  return toDocumentWorkspaceStatus(document);
}

async function findLatestChecklistRunSummaryForDocument(
  prisma: PrismaClient,
  input: {
    documentId: string;
    userId: string;
  }
): Promise<ChecklistRunSummary | null> {
  const rows = await prisma.$queryRaw<DocumentChecklistRunSummaryRow[]>(Prisma.sql`
    SELECT
      run.id,
      run."documentId" AS "documentId",
      run."userId" AS "userId",
      run.status::text AS status,
      run."failureReason" AS "failureReason",
      run."totalQuestions" AS "totalQuestions",
      run."completedQuestions" AS "completedQuestions",
      run."verifiedFindingCount" AS "verifiedFindingCount",
      run."missingEvidenceCount" AS "missingEvidenceCount",
      run."citationSupportRate" AS "citationSupportRate",
      run."averageConfidence" AS "averageConfidence",
      run."startedAt" AS "startedAt",
      run."completedAt" AS "completedAt",
      run."failedAt" AS "failedAt",
      run."createdAt" AS "createdAt",
      run."updatedAt" AS "updatedAt",
      template.id AS "templateId",
      template.key AS "templateKey",
      template.name AS "templateName",
      template.version AS "templateVersion",
      COALESCE(finding_counts."findingCount", 0) AS "findingCount"
    FROM "ChecklistRun" AS run
    INNER JOIN "ChecklistTemplate" AS template
      ON template.id = run."templateId"
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS "findingCount"
      FROM "ChecklistFinding" AS finding
      WHERE finding."runId" = run.id
        AND finding."documentId" = run."documentId"
    ) AS finding_counts ON true
    WHERE run."documentId" = ${input.documentId}
      AND run."userId" = ${input.userId}
    ORDER BY run."createdAt" DESC
    LIMIT 1
  `);

  return rows[0] ? toChecklistRunSummaryFromRow(rows[0]) : null;
}

export async function getOwnedLatestChecklistRunSummary(
  documentId: string,
  userId: string
): Promise<LatestChecklistRunSummaryResponse> {
  const prisma = getPrisma();

  const [document, run] = await Promise.all([
    prisma.document.findFirst({
      where: {
        id: documentId,
        userId,
        archivedAt: null
      },
      select: {
        id: true
      }
    }),
    findLatestChecklistRunSummaryForDocument(prisma, {
      documentId,
      userId
    })
  ]);

  if (!document) {
    throw notFound("Document");
  }

  return {
    documentId,
    run
  };
}

async function listChecklistRunFindingsForRun(
  prisma: PrismaClient,
  input: {
    documentId: string;
    runId: string;
    cursor?: string | null;
    take?: number;
  }
): Promise<ChecklistFindingListResponse> {
  const take = normalizeChecklistFindingListTake(input.take);
  const cursorFilter = input.cursor
    ? Prisma.sql`
        AND (question.position, finding.id) > (
          SELECT cursor_question.position, cursor_finding.id
          FROM "ChecklistFinding" AS cursor_finding
          INNER JOIN "ChecklistQuestion" AS cursor_question
            ON cursor_question.id = cursor_finding."questionId"
          WHERE cursor_finding.id = ${input.cursor}
            AND cursor_finding."runId" = ${input.runId}
            AND cursor_finding."documentId" = ${input.documentId}
          LIMIT 1
        )
      `
    : Prisma.empty;
  const records = await prisma.$queryRaw<DocumentChecklistFindingListRow[]>(Prisma.sql`
    SELECT
      finding.id,
      finding.status::text AS status,
      finding."executionStatus"::text AS "executionStatus",
      finding."riskLevel"::text AS "riskLevel",
      finding.answer,
      finding.rationale,
      finding.confidence,
      finding."citationQuoteVerified" AS "citationQuoteVerified",
      finding."evidenceMissing" AS "evidenceMissing",
      finding."qualityIssues" AS "qualityIssues",
      finding."reviewerStatus"::text AS "reviewerStatus",
      finding."reviewerNote" AS "reviewerNote",
      finding."reviewedBy" AS "reviewedBy",
      finding."reviewedAt" AS "reviewedAt",
      finding."createdAt" AS "createdAt",
      finding."updatedAt" AS "updatedAt",
      question.id AS "questionId",
      question.key AS "questionKey",
      question.label AS "questionLabel",
      question.prompt AS "questionPrompt",
      question.position AS "questionPosition",
      COALESCE(citation_counts."citationCount", 0) AS "citationCount",
      COALESCE(citation_counts."verifiedCitationCount", 0) AS "verifiedCitationCount",
      primary_citation."pageNumber" AS "primaryPageNumber",
      primary_citation.section AS "primarySection",
      primary_citation."chunkPosition" AS "primaryChunkPosition"
    FROM "ChecklistFinding" AS finding
    INNER JOIN "ChecklistQuestion" AS question
      ON question.id = finding."questionId"
    LEFT JOIN LATERAL (
      SELECT
        citation."pageNumber",
        citation.section,
        citation."chunkPosition"
      FROM "ChecklistFindingCitation" AS citation
      WHERE citation."findingId" = finding.id
        AND citation."documentId" = ${input.documentId}
      ORDER BY citation."citationIndex" ASC
      LIMIT 1
    ) AS primary_citation ON true
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS "citationCount",
        COUNT(*) FILTER (WHERE citation.verified = true)::int AS "verifiedCitationCount"
      FROM "ChecklistFindingCitation" AS citation
      WHERE citation."findingId" = finding.id
        AND citation."documentId" = ${input.documentId}
    ) AS citation_counts ON true
    WHERE finding."runId" = ${input.runId}
      AND finding."documentId" = ${input.documentId}
      ${cursorFilter}
    ORDER BY question.position ASC, finding.id ASC
    LIMIT ${take + 1}
  `);

  const visibleRecords = records.slice(0, take);
  const hasMore = records.length > take;

  return {
    documentId: input.documentId,
    runId: input.runId,
    findings: visibleRecords.map(toChecklistFindingListItemFromRow),
    nextCursor: hasMore ? visibleRecords[visibleRecords.length - 1]?.id ?? null : null,
    hasMore
  };
}

export async function getOwnedLatestChecklistRunWorkspace(input: {
  documentId: string;
  userId: string;
  take?: number;
}): Promise<LatestChecklistRunWorkspaceResponse> {
  const prisma = getPrisma();

  const [document, run] = await Promise.all([
    prisma.document.findFirst({
      where: {
        id: input.documentId,
        userId: input.userId,
        archivedAt: null
      },
      select: {
        id: true
      }
    }),
    findLatestChecklistRunSummaryForDocument(prisma, {
      documentId: input.documentId,
      userId: input.userId
    })
  ]);

  if (!document) {
    throw notFound("Document");
  }

  if (!run) {
    return {
      documentId: input.documentId,
      run: null,
      findings: null
    };
  }

  return {
    documentId: input.documentId,
    run,
    findings: await listChecklistRunFindingsForRun(prisma, {
      documentId: input.documentId,
      runId: run.id,
      take: input.take
    })
  };
}

export async function listOwnedChecklistRunFindings(input: {
  documentId: string;
  runId: string;
  userId: string;
  cursor?: string | null;
  take?: number;
}): Promise<ChecklistFindingListResponse> {
  const prisma = getPrisma();

  const run = await prisma.checklistRun.findFirst({
    where: {
      id: input.runId,
      documentId: input.documentId,
      userId: input.userId,
      document: {
        archivedAt: null
      }
    },
    select: {
      id: true
    }
  });

  if (!run) {
    throw notFound("Checklist run");
  }

  return listChecklistRunFindingsForRun(prisma, {
    documentId: input.documentId,
    runId: input.runId,
    cursor: input.cursor,
    take: input.take
  });
}

export async function getOwnedChecklistFindingCitations(input: {
  documentId: string;
  findingId: string;
  userId: string;
}): Promise<ChecklistFindingCitationsResponse> {
  const prisma = getPrisma();

  const finding = await prisma.checklistFinding.findFirst({
    where: {
      id: input.findingId,
      documentId: input.documentId,
      run: {
        documentId: input.documentId,
        userId: input.userId,
        document: {
          archivedAt: null
        }
      }
    },
    select: {
      id: true,
      citations: {
        where: {
          documentId: input.documentId
        },
        orderBy: {
          citationIndex: "asc"
        },
        select: DOCUMENT_CHECKLIST_FINDING_CITATION_SELECT
      }
    }
  });

  if (!finding) {
    throw notFound("Checklist finding");
  }

  return {
    documentId: input.documentId,
    findingId: input.findingId,
    citations: finding.citations.map(toChecklistFindingCitation)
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
    previousFailureReason: document.failureReason,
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
