import type {
  ChecklistRunStatus,
  DocumentProcessingStageStatus,
  DocumentProcessingStageType,
  DocumentProcessingQueueOutboxStatus,
  DocumentStatus,
  Prisma,
  PrismaClient,
  WorkflowPhaseTimingStatus
} from "@prisma/client";
import { badRequest, notFound } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import { buildClaimableDocumentProcessingQueueOutboxWhere } from "@/lib/services/processing/document-processing-queue-outbox-policy";
import type {
  DocumentChecklistRunTimingResponse,
  ProjectChecklistRunTimingResponse,
  QueueBacklogResponse,
  QueueBacklogStatusBucket,
  ChecklistRunQueueBacklogSummary,
  DocumentProcessingRunTimingResponse,
  RunTimingSummary,
  RunTimingWaterfallItem
} from "@/types/api";

type RunTimingClient = {
  document: Pick<PrismaClient["document"], "findFirst">;
  checklistRun: Pick<PrismaClient["checklistRun"], "findFirst" | "count" | "aggregate">;
  projectChecklistRun: Pick<PrismaClient["projectChecklistRun"], "findFirst" | "count" | "aggregate">;
  projectChecklistRunDocument: Pick<PrismaClient["projectChecklistRunDocument"], "count" | "aggregate">;
  workflowPhaseTiming: Pick<PrismaClient["workflowPhaseTiming"], "findMany">;
  documentProcessingQueueOutbox: Pick<PrismaClient["documentProcessingQueueOutbox"], "aggregate" | "count">;
};

type DocumentChecklistRunScope = {
  userId: string;
  documentId: string;
  runId: string;
  now?: Date;
  client?: RunTimingClient;
};

type DocumentProcessingRunScope = {
  userId: string;
  documentId: string;
  processingRunId: string;
  now?: Date;
  client?: RunTimingClient;
};

type ProjectChecklistRunScope = {
  userId: string;
  projectId: string;
  runId: string;
  now?: Date;
  client?: RunTimingClient;
};

type QueueBacklogScope = {
  userId: string;
  now?: Date;
  client?: RunTimingClient;
};

type TimingRunRecord<TStatus extends string = ChecklistRunStatus> = {
  id: string;
  status: TStatus;
  startedAt: Date;
  completedAt: Date | null;
  failedAt: Date | null;
};

const BASE_RUN_TIMING_SELECT = {
  id: true,
  phaseType: true,
  phaseName: true,
  status: true,
  startedAt: true,
  completedAt: true,
  failedAt: true,
  projectRunDocumentId: true,
  durationMs: true,
  inputCount: true,
  outputCount: true,
  retrievedChunkCount: true,
  citationCount: true,
  findingCount: true,
  documentCount: true,
  questionCount: true,
  provider: true,
  model: true,
  errorClass: true,
  errorCode: true
} as const satisfies Prisma.WorkflowPhaseTimingSelect;

const MODEL_USAGE_RUN_TIMING_SELECT = {
  cacheCreationInputTokens: true,
  cacheReadInputTokens: true,
  estimatedCostUsd: true
} as const satisfies Prisma.WorkflowPhaseTimingSelect;

const RUN_TIMING_SELECT = {
  ...BASE_RUN_TIMING_SELECT,
  ...MODEL_USAGE_RUN_TIMING_SELECT
} as const satisfies Prisma.WorkflowPhaseTimingSelect;

type BaseRunTimingRecord = Prisma.WorkflowPhaseTimingGetPayload<{
  select: typeof BASE_RUN_TIMING_SELECT;
}>;

type ModelUsageRunTimingFields = {
  cacheCreationInputTokens: number | null;
  cacheReadInputTokens: number | null;
  estimatedCostUsd: number | null;
};

type RunTimingRecord = Prisma.WorkflowPhaseTimingGetPayload<{
  select: typeof RUN_TIMING_SELECT;
}>;

type DocumentProcessingStageRecord = {
  stage: DocumentProcessingStageType;
  status: DocumentProcessingStageStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  failedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type DocumentProcessingRunDocumentRecord = {
  id: string;
  status: DocumentStatus;
  processingRunId: string | null;
  createdAt: Date;
  updatedAt: Date;
  uploadCompletedAt: Date | null;
  processingStages: DocumentProcessingStageRecord[];
};

const QUEUE_BACKLOG_STATUSES = ["PENDING", "PROCESSING", "FAILED"] as const satisfies readonly DocumentProcessingQueueOutboxStatus[];

function getRunTimingClient(client?: RunTimingClient): RunTimingClient {
  return client ?? getPrisma();
}

function requireScopeId(value: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw badRequest(`${label} is required.`);
  }

  return trimmed;
}

function elapsedFrom(startedAt: Date, endedAt: Date): number {
  return Math.max(endedAt.getTime() - startedAt.getTime(), 0);
}

function countPhases(timings: RunTimingRecord[], status: WorkflowPhaseTimingStatus): number {
  return timings.filter((timing) => timing.status === status).length;
}

function sumRecordedDuration(timings: RunTimingRecord[]): number {
  return timings.reduce((total, timing) => total + (timing.durationMs ?? 0), 0);
}

function toWaterfallItem(timing: RunTimingRecord): RunTimingWaterfallItem {
  return {
    id: timing.id,
    phaseType: timing.phaseType,
    phaseName: timing.phaseName,
    status: timing.status,
    startedAt: timing.startedAt.toISOString(),
    completedAt: timing.completedAt?.toISOString() ?? null,
    failedAt: timing.failedAt?.toISOString() ?? null,
    projectRunDocumentId: timing.projectRunDocumentId,
    durationMs: timing.durationMs,
    inputCount: timing.inputCount,
    outputCount: timing.outputCount,
    cacheCreationInputTokens: timing.cacheCreationInputTokens,
    cacheReadInputTokens: timing.cacheReadInputTokens,
    estimatedCostUsd: timing.estimatedCostUsd,
    retrievedChunkCount: timing.retrievedChunkCount,
    citationCount: timing.citationCount,
    findingCount: timing.findingCount,
    documentCount: timing.documentCount,
    questionCount: timing.questionCount,
    provider: timing.provider,
    model: timing.model,
    errorClass: timing.errorClass,
    errorCode: timing.errorCode
  };
}

function buildRunTimingSummary<TStatus extends string>(
  run: TimingRunRecord<TStatus>,
  timings: RunTimingRecord[],
  now: Date
): RunTimingSummary<TStatus> {
  const endedAt = run.completedAt ?? run.failedAt ?? now;

  return {
    runId: run.id,
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
    failedAt: run.failedAt?.toISOString() ?? null,
    runElapsedMs: elapsedFrom(run.startedAt, endedAt),
    recordedDurationMs: sumRecordedDuration(timings),
    phaseCount: timings.length,
    runningPhaseCount: countPhases(timings, "RUNNING"),
    completedPhaseCount: countPhases(timings, "COMPLETED"),
    failedPhaseCount: countPhases(timings, "FAILED"),
    waterfall: timings.map(toWaterfallItem)
  };
}

function getEarliestDate(dates: Array<Date | null | undefined>): Date | null {
  return dates
    .filter((date): date is Date => date instanceof Date)
    .sort((first, second) => first.getTime() - second.getTime())[0] ?? null;
}

function getLatestDate(dates: Array<Date | null | undefined>): Date | null {
  return dates
    .filter((date): date is Date => date instanceof Date)
    .sort((first, second) => second.getTime() - first.getTime())[0] ?? null;
}

function getDocumentProcessingRunStatus(input: {
  document: DocumentProcessingRunDocumentRecord;
  processingRunId: string;
  completedAt: Date | null;
  failedAt: Date | null;
}): DocumentStatus {
  if (input.document.processingRunId === input.processingRunId) {
    return input.document.status;
  }

  if (input.completedAt) {
    return "EXTRACTED";
  }

  if (input.failedAt) {
    return "FAILED";
  }

  return "PROCESSING";
}

function buildDocumentProcessingTimingRun(input: {
  document: DocumentProcessingRunDocumentRecord;
  processingRunId: string;
  timings: RunTimingRecord[];
}): TimingRunRecord<DocumentStatus> {
  const timingStartedAt = getEarliestDate(input.timings.map((timing) => timing.startedAt));
  const stageStartedAt = getEarliestDate(input.document.processingStages.flatMap((stage) => [
    stage.startedAt,
    stage.createdAt
  ]));
  const startedAt = timingStartedAt ?? stageStartedAt ?? input.document.createdAt;
  const readyStage = input.document.processingStages.find((stage) => (
    stage.stage === "READY_FOR_CHECKLIST" && stage.status === "COMPLETED"
  ));
  const failedAt = getLatestDate([
    ...input.document.processingStages.map((stage) => stage.failedAt),
    input.document.processingRunId === input.processingRunId && input.document.status === "FAILED"
      ? input.document.updatedAt
      : null
  ]);
  const completedAt = readyStage?.completedAt ?? (
    input.document.processingRunId === input.processingRunId && input.document.status === "EXTRACTED"
      ? input.document.updatedAt
      : null
  );

  return {
    id: input.processingRunId,
    status: getDocumentProcessingRunStatus({
      document: input.document,
      processingRunId: input.processingRunId,
      completedAt,
      failedAt
    }),
    startedAt,
    completedAt,
    failedAt
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isModelUsageTimingSelectValidationError(error: unknown): boolean {
  if (!isRecord(error) || error.name !== "PrismaClientValidationError") {
    return false;
  }

  const message = typeof error.message === "string" ? error.message : "";
  return [
    "cacheCreationInputTokens",
    "cacheReadInputTokens",
    "estimatedCostUsd"
  ].some((fieldName) => message.includes(fieldName));
}

function toRunTimingRecord(
  timing: BaseRunTimingRecord & Partial<ModelUsageRunTimingFields>
): RunTimingRecord {
  return {
    ...timing,
    cacheCreationInputTokens: timing.cacheCreationInputTokens ?? null,
    cacheReadInputTokens: timing.cacheReadInputTokens ?? null,
    estimatedCostUsd: timing.estimatedCostUsd ?? null
  };
}

async function getRunTimings(
  client: RunTimingClient,
  where: Prisma.WorkflowPhaseTimingWhereInput
): Promise<RunTimingRecord[]> {
  const orderBy = [
    { startedAt: "asc" },
    { id: "asc" }
  ] as const satisfies Prisma.WorkflowPhaseTimingOrderByWithRelationInput[];

  try {
    const timings = await client.workflowPhaseTiming.findMany({
      where,
      select: RUN_TIMING_SELECT,
      orderBy
    });

    return timings.map(toRunTimingRecord);
  } catch (error) {
    if (!isModelUsageTimingSelectValidationError(error)) {
      throw error;
    }

    const timings = await client.workflowPhaseTiming.findMany({
      where,
      select: BASE_RUN_TIMING_SELECT,
      orderBy
    });

    return timings.map(toRunTimingRecord);
  }
}

export async function getDocumentProcessingRunTimingSummary(
  input: DocumentProcessingRunScope
): Promise<DocumentProcessingRunTimingResponse> {
  const userId = requireScopeId(input.userId, "User id");
  const documentId = requireScopeId(input.documentId, "Document id");
  const processingRunId = requireScopeId(input.processingRunId, "Processing run id");
  const client = getRunTimingClient(input.client);
  const now = input.now ?? new Date();

  const document = await client.document.findFirst({
    where: {
      id: documentId,
      userId,
      archivedAt: null
    },
    select: {
      id: true,
      status: true,
      processingRunId: true,
      createdAt: true,
      updatedAt: true,
      uploadCompletedAt: true,
      processingStages: {
        where: {
          processingRunId
        },
        select: {
          stage: true,
          status: true,
          startedAt: true,
          completedAt: true,
          failedAt: true,
          createdAt: true,
          updatedAt: true
        }
      }
    }
  });

  if (!document) {
    throw notFound("Document");
  }

  const timings = await getRunTimings(client, {
    userId,
    documentId,
    processingRunId,
    phaseType: "DOCUMENT_PROCESSING"
  });

  if (
    document.processingRunId !== processingRunId &&
    document.processingStages.length === 0 &&
    timings.length === 0
  ) {
    throw notFound("Document processing run");
  }

  const run = buildDocumentProcessingTimingRun({
    document,
    processingRunId,
    timings
  });

  return {
    documentId,
    processingRunId,
    currentProcessingRun: document.processingRunId === processingRunId,
    ...buildRunTimingSummary(run, timings, now)
  };
}

export async function getDocumentChecklistRunTimingSummary(
  input: DocumentChecklistRunScope
): Promise<DocumentChecklistRunTimingResponse> {
  const userId = requireScopeId(input.userId, "User id");
  const documentId = requireScopeId(input.documentId, "Document id");
  const runId = requireScopeId(input.runId, "Checklist run id");
  const client = getRunTimingClient(input.client);
  const now = input.now ?? new Date();

  const run = await client.checklistRun.findFirst({
    where: {
      id: runId,
      documentId,
      userId,
      document: {
        userId,
        archivedAt: null
      }
    },
    select: {
      id: true,
      status: true,
      startedAt: true,
      completedAt: true,
      failedAt: true
    }
  });

  if (!run) {
    throw notFound("Checklist run");
  }

  const timings = await getRunTimings(client, {
    userId,
    documentId,
    checklistRunId: run.id
  });

  return {
    documentId,
    ...buildRunTimingSummary(run, timings, now)
  };
}

export async function getProjectChecklistRunTimingSummary(
  input: ProjectChecklistRunScope
): Promise<ProjectChecklistRunTimingResponse> {
  const userId = requireScopeId(input.userId, "User id");
  const projectId = requireScopeId(input.projectId, "Project id");
  const runId = requireScopeId(input.runId, "Project checklist run id");
  const client = getRunTimingClient(input.client);
  const now = input.now ?? new Date();

  const run = await client.projectChecklistRun.findFirst({
    where: {
      id: runId,
      projectId,
      userId,
      project: {
        userId,
        archivedAt: null
      }
    },
    select: {
      id: true,
      status: true,
      totalDocuments: true,
      completedDocuments: true,
      failedDocuments: true,
      startedAt: true,
      completedAt: true,
      failedAt: true
    }
  });

  if (!run) {
    throw notFound("Project checklist run");
  }

  const timings = await getRunTimings(client, {
    userId,
    projectId,
    projectRunId: run.id
  });

  return {
    projectId,
    totalDocuments: run.totalDocuments,
    completedDocuments: run.completedDocuments,
    failedDocuments: run.failedDocuments,
    ...buildRunTimingSummary(run, timings, now)
  };
}

function ageMs(now: Date, date: Date | null): number | null {
  return date ? Math.max(now.getTime() - date.getTime(), 0) : null;
}

function activeChecklistRunWhere(userId: string): Prisma.ChecklistRunWhereInput {
  return {
    userId,
    status: "RUNNING",
    document: {
      userId,
      archivedAt: null
    }
  };
}

function activeProjectChecklistRunWhere(userId: string): Prisma.ProjectChecklistRunWhereInput {
  return {
    userId,
    status: "RUNNING",
    project: {
      userId,
      archivedAt: null
    }
  };
}

function projectChecklistRunDocumentWhere(userId: string): Prisma.ProjectChecklistRunDocumentWhereInput {
  return {
    userId,
    project: {
      userId,
      archivedAt: null
    }
  };
}

async function getQueueBacklogBucket(
  client: RunTimingClient,
  userId: string,
  status: DocumentProcessingQueueOutboxStatus,
  now: Date
): Promise<QueueBacklogStatusBucket> {
  const aggregate = await client.documentProcessingQueueOutbox.aggregate({
    where: {
      userId,
      status
    },
    _count: {
      _all: true
    },
    _min: {
      createdAt: true
    }
  });
  const oldestCreatedAt = aggregate._min.createdAt;

  return {
    status,
    count: aggregate._count._all,
    oldestCreatedAt: oldestCreatedAt?.toISOString() ?? null,
    oldestAgeMs: ageMs(now, oldestCreatedAt)
  };
}

async function getDocumentChecklistRunBacklogSummary(
  client: RunTimingClient,
  userId: string,
  now: Date
): Promise<ChecklistRunQueueBacklogSummary> {
  const activeWhere = activeChecklistRunWhere(userId);
  const [queuedCount, runningCount, staleCount, failedCount, oldestQueued] = await Promise.all([
    client.checklistRun.count({
      where: {
        ...activeWhere,
        lockExpiresAt: null
      }
    }),
    client.checklistRun.count({
      where: {
        ...activeWhere,
        lockExpiresAt: { gt: now }
      }
    }),
    client.checklistRun.count({
      where: {
        ...activeWhere,
        lockExpiresAt: { lt: now }
      }
    }),
    client.checklistRun.count({
      where: {
        userId,
        status: "FAILED",
        document: {
          userId,
          archivedAt: null
        }
      }
    }),
    client.checklistRun.aggregate({
      where: activeWhere,
      _min: {
        createdAt: true
      }
    })
  ]);
  const oldestQueuedAt = oldestQueued._min.createdAt;

  return {
    totalBacklogCount: queuedCount + runningCount + staleCount + failedCount,
    queuedCount,
    runningCount,
    staleCount,
    claimableCount: queuedCount + staleCount,
    failedCount,
    oldestQueuedAt: oldestQueuedAt?.toISOString() ?? null,
    oldestQueuedAgeMs: ageMs(now, oldestQueuedAt)
  };
}

async function getProjectChecklistRunBacklogSummary(
  client: RunTimingClient,
  userId: string,
  now: Date
): Promise<ChecklistRunQueueBacklogSummary> {
  const activeWhere = activeProjectChecklistRunWhere(userId);
  const [queuedCount, runningCount, staleCount, failedCount, oldestQueued] = await Promise.all([
    client.projectChecklistRun.count({
      where: {
        ...activeWhere,
        lockExpiresAt: null
      }
    }),
    client.projectChecklistRun.count({
      where: {
        ...activeWhere,
        lockExpiresAt: { gt: now }
      }
    }),
    client.projectChecklistRun.count({
      where: {
        ...activeWhere,
        lockExpiresAt: { lt: now }
      }
    }),
    client.projectChecklistRun.count({
      where: {
        userId,
        status: "FAILED",
        project: {
          userId,
          archivedAt: null
        }
      }
    }),
    client.projectChecklistRun.aggregate({
      where: activeWhere,
      _min: {
        createdAt: true
      }
    })
  ]);
  const oldestQueuedAt = oldestQueued._min.createdAt;

  return {
    totalBacklogCount: queuedCount + runningCount + staleCount + failedCount,
    queuedCount,
    runningCount,
    staleCount,
    claimableCount: queuedCount + staleCount,
    failedCount,
    oldestQueuedAt: oldestQueuedAt?.toISOString() ?? null,
    oldestQueuedAgeMs: ageMs(now, oldestQueuedAt)
  };
}

async function getProjectChecklistRunDocumentBacklogSummary(
  client: RunTimingClient,
  userId: string,
  now: Date
): Promise<ChecklistRunQueueBacklogSummary> {
  const ownedWhere = projectChecklistRunDocumentWhere(userId);
  const [queuedCount, runningCount, failedCount, oldestQueued] = await Promise.all([
    client.projectChecklistRunDocument.count({
      where: {
        ...ownedWhere,
        status: "QUEUED"
      }
    }),
    client.projectChecklistRunDocument.count({
      where: {
        ...ownedWhere,
        status: {
          in: ["STARTING_CHECKLIST", "RUNNING_CHECKLIST", "CHECKLIST_COMPLETED", "MATRIX_PERSISTING"]
        }
      }
    }),
    client.projectChecklistRunDocument.count({
      where: {
        ...ownedWhere,
        status: "FAILED"
      }
    }),
    client.projectChecklistRunDocument.aggregate({
      where: {
        ...ownedWhere,
        status: "QUEUED"
      },
      _min: {
        createdAt: true
      }
    })
  ]);
  const oldestQueuedAt = oldestQueued._min.createdAt;

  return {
    totalBacklogCount: queuedCount + runningCount + failedCount,
    queuedCount,
    runningCount,
    staleCount: 0,
    claimableCount: queuedCount,
    failedCount,
    oldestQueuedAt: oldestQueuedAt?.toISOString() ?? null,
    oldestQueuedAgeMs: ageMs(now, oldestQueuedAt)
  };
}

export async function getQueueBacklogSummary(input: QueueBacklogScope): Promise<QueueBacklogResponse> {
  const userId = requireScopeId(input.userId, "User id");
  const client = getRunTimingClient(input.client);
  const now = input.now ?? new Date();
  const [
    buckets,
    claimableCount,
    deferredCount,
    oldestQueued,
    documentChecklistRuns,
    projectChecklistRuns,
    projectChecklistRunDocuments
  ] = await Promise.all([
    Promise.all(QUEUE_BACKLOG_STATUSES.map((status) => getQueueBacklogBucket(client, userId, status, now))),
    client.documentProcessingQueueOutbox.count({
      where: {
        userId,
        ...buildClaimableDocumentProcessingQueueOutboxWhere(now)
      }
    }),
    client.documentProcessingQueueOutbox.count({
      where: {
        userId,
        status: "PENDING",
        nextAttemptAt: { gt: now }
      }
    }),
    client.documentProcessingQueueOutbox.aggregate({
      where: {
        userId,
        status: "PENDING"
      },
      _min: {
        createdAt: true
      }
    }),
    getDocumentChecklistRunBacklogSummary(client, userId, now),
    getProjectChecklistRunBacklogSummary(client, userId, now),
    getProjectChecklistRunDocumentBacklogSummary(client, userId, now)
  ]);

  const pendingCount = buckets.find((bucket) => bucket.status === "PENDING")?.count ?? 0;
  const runningCount = buckets.find((bucket) => bucket.status === "PROCESSING")?.count ?? 0;
  const failedCount = buckets.find((bucket) => bucket.status === "FAILED")?.count ?? 0;
  const oldestQueuedAt = oldestQueued._min.createdAt;

  return {
    generatedAt: now.toISOString(),
    scope: "current-user",
    provider: "inngest",
    documentProcessingOutbox: {
      totalBacklogCount: pendingCount + runningCount + failedCount,
      pendingCount,
      claimableCount,
      runningCount,
      failedCount,
      deferredCount,
      oldestQueuedAt: oldestQueuedAt?.toISOString() ?? null,
      oldestQueuedAgeMs: ageMs(now, oldestQueuedAt),
      buckets
    },
    documentChecklistRuns,
    projectChecklistRuns,
    projectChecklistRunDocuments
  };
}
