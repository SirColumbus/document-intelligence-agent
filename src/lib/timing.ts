import { Prisma } from "@prisma/client";
import type {
  PrismaClient,
  WorkflowPhaseTiming,
  WorkflowPhaseTimingStatus,
  WorkflowPhaseTimingType
} from "@prisma/client";
import { getPrisma } from "@/lib/server/prisma";

export type { WorkflowPhaseTiming } from "@prisma/client";

export type TimingMark = {
  readonly startedAtMs: number;
};

type WorkflowPhaseTimingClient = Pick<PrismaClient, "workflowPhaseTiming">;

export type WorkflowPhaseTimingScope = {
  userId: string;
  documentId?: string | null;
  processingRunId?: string | null;
  checklistRunId?: string | null;
  projectId?: string | null;
  projectRunId?: string | null;
  projectRunDocumentId?: string | null;
  projectDocumentId?: string | null;
  questionId?: string | null;
  projectMatrixCellId?: string | null;
};

export type WorkflowPhaseTimingCounts = {
  durationMs?: number | null;
  inputCount?: number | null;
  outputCount?: number | null;
  cacheCreationInputTokens?: number | null;
  cacheReadInputTokens?: number | null;
  estimatedCostUsd?: number | null;
  retrievedChunkCount?: number | null;
  citationCount?: number | null;
  findingCount?: number | null;
  documentCount?: number | null;
  questionCount?: number | null;
};

export type WorkflowPhaseTimingModelIdentifiers = {
  provider?: string | null;
  model?: string | null;
};

export type WorkflowPhaseTimingPhase = {
  phaseType: WorkflowPhaseTimingType;
  phaseName: string;
};

export type WorkflowPhaseTimingWriteInput = WorkflowPhaseTimingScope &
  WorkflowPhaseTimingPhase &
  WorkflowPhaseTimingCounts &
  WorkflowPhaseTimingModelIdentifiers & {
    dedupeKey?: string | null;
    startedAt?: Date;
    now?: Date;
    client?: WorkflowPhaseTimingClient;
  };

export type WorkflowPhaseTimingFinishInput = WorkflowPhaseTimingWriteInput & {
  id?: string;
};

export type WorkflowPhaseTimingFailureInput = WorkflowPhaseTimingFinishInput & {
  error?: unknown;
  errorClass?: string | null;
  errorCode?: string | null;
};

export type WorkflowPhaseTimingQueryInput = {
  userId: string;
  documentId?: string | null;
  processingRunId?: string | null;
  checklistRunId?: string | null;
  projectId?: string | null;
  projectRunId?: string | null;
  projectRunDocumentId?: string | null;
  projectDocumentId?: string | null;
  questionId?: string | null;
  projectMatrixCellId?: string | null;
  phaseTypes?: readonly WorkflowPhaseTimingType[];
  statuses?: readonly WorkflowPhaseTimingStatus[];
  take?: number;
};

const WORKFLOW_PHASE_TIMING_DEFAULT_TAKE = 100;
const WORKFLOW_PHASE_TIMING_MAX_TAKE = 500;

export function startTiming(): TimingMark {
  return {
    startedAtMs: Date.now()
  };
}

export function elapsedMs(mark: TimingMark): number {
  return Math.max(Date.now() - mark.startedAtMs, 0);
}

export async function timeAsync<TResult>(task: () => Promise<TResult>): Promise<{
  result: TResult;
  durationMs: number;
}> {
  const mark = startTiming();
  const result = await task();

  return {
    result,
    durationMs: elapsedMs(mark)
  };
}

function getWorkflowPhaseTimingClient(client?: WorkflowPhaseTimingClient): WorkflowPhaseTimingClient {
  return client ?? getPrisma();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeTelemetryNumber(value: number | null | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return Math.trunc(value);
}

function normalizeTelemetryCost(value: number | null | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return value;
}

function normalizeTelemetryString(value: string | null | undefined, maxLength: number): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  return trimmed.slice(0, maxLength);
}

function normalizeTake(value: number | undefined): number {
  const normalized = normalizeTelemetryNumber(value);
  if (normalized === undefined || normalized === 0) {
    return WORKFLOW_PHASE_TIMING_DEFAULT_TAKE;
  }

  return Math.min(normalized, WORKFLOW_PHASE_TIMING_MAX_TAKE);
}

function safeErrorClass(error: unknown): string | null {
  if (error instanceof Error) {
    return normalizeTelemetryString(error.constructor.name, 120);
  }

  if (isRecord(error) && typeof error.name === "string") {
    return normalizeTelemetryString(error.name, 120);
  }

  if (error === null || error === undefined) {
    return null;
  }

  return normalizeTelemetryString(typeof error, 120);
}

function safeErrorCode(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }

  return normalizeTelemetryString(typeof error.code === "string" ? error.code : null, 120);
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    isRecord(error)
  ) && error.code === "P2002";
}

function deriveDurationMs(input: WorkflowPhaseTimingFinishInput, finishedAt: Date): number | undefined {
  const explicitDurationMs = normalizeTelemetryNumber(input.durationMs);
  if (explicitDurationMs !== undefined) {
    return explicitDurationMs;
  }

  if (input.startedAt) {
    return Math.max(finishedAt.getTime() - input.startedAt.getTime(), 0);
  }

  return undefined;
}

function workflowPhaseTimingScopeData(input: WorkflowPhaseTimingScope): Pick<
  Prisma.WorkflowPhaseTimingUncheckedCreateInput,
  | "userId"
  | "documentId"
  | "processingRunId"
  | "checklistRunId"
  | "projectId"
  | "projectRunId"
  | "projectRunDocumentId"
  | "projectDocumentId"
  | "questionId"
  | "projectMatrixCellId"
> {
  return {
    userId: input.userId,
    documentId: input.documentId ?? null,
    processingRunId: input.processingRunId ?? null,
    checklistRunId: input.checklistRunId ?? null,
    projectId: input.projectId ?? null,
    projectRunId: input.projectRunId ?? null,
    projectRunDocumentId: input.projectRunDocumentId ?? null,
    projectDocumentId: input.projectDocumentId ?? null,
    questionId: input.questionId ?? null,
    projectMatrixCellId: input.projectMatrixCellId ?? null
  };
}

function workflowPhaseTimingTelemetryData(
  input: WorkflowPhaseTimingCounts & WorkflowPhaseTimingModelIdentifiers
): Pick<
  Prisma.WorkflowPhaseTimingUncheckedCreateInput,
  | "durationMs"
  | "inputCount"
  | "outputCount"
  | "cacheCreationInputTokens"
  | "cacheReadInputTokens"
  | "estimatedCostUsd"
  | "retrievedChunkCount"
  | "citationCount"
  | "findingCount"
  | "documentCount"
  | "questionCount"
  | "provider"
  | "model"
> {
  return {
    durationMs: normalizeTelemetryNumber(input.durationMs),
    inputCount: normalizeTelemetryNumber(input.inputCount),
    outputCount: normalizeTelemetryNumber(input.outputCount),
    cacheCreationInputTokens: normalizeTelemetryNumber(input.cacheCreationInputTokens),
    cacheReadInputTokens: normalizeTelemetryNumber(input.cacheReadInputTokens),
    estimatedCostUsd: normalizeTelemetryCost(input.estimatedCostUsd),
    retrievedChunkCount: normalizeTelemetryNumber(input.retrievedChunkCount),
    citationCount: normalizeTelemetryNumber(input.citationCount),
    findingCount: normalizeTelemetryNumber(input.findingCount),
    documentCount: normalizeTelemetryNumber(input.documentCount),
    questionCount: normalizeTelemetryNumber(input.questionCount),
    provider: normalizeTelemetryString(input.provider, 120),
    model: normalizeTelemetryString(input.model, 160)
  };
}

function workflowPhaseTimingCreateData(
  input: WorkflowPhaseTimingWriteInput,
  status: WorkflowPhaseTimingStatus,
  now: Date
): Prisma.WorkflowPhaseTimingUncheckedCreateInput {
  return {
    ...workflowPhaseTimingScopeData(input),
    ...workflowPhaseTimingTelemetryData(input),
    phaseType: input.phaseType,
    phaseName: normalizeTelemetryString(input.phaseName, 160) ?? input.phaseType,
    status,
    startedAt: input.startedAt ?? now,
    completedAt: status === "COMPLETED" ? now : null,
    failedAt: status === "FAILED" ? now : null,
    dedupeKey: normalizeTelemetryString(input.dedupeKey, 240),
    errorClass: null,
    errorCode: null
  };
}

function workflowPhaseTimingCompleteUpdateData(
  input: WorkflowPhaseTimingFinishInput,
  completedAt: Date
): Prisma.WorkflowPhaseTimingUncheckedUpdateInput {
  return {
    ...workflowPhaseTimingTelemetryData({
      ...input,
      durationMs: deriveDurationMs(input, completedAt)
    }),
    status: "COMPLETED",
    completedAt,
    failedAt: null,
    errorClass: null,
    errorCode: null
  };
}

function workflowPhaseTimingFailureErrorData(
  input: WorkflowPhaseTimingFailureInput
): Pick<Prisma.WorkflowPhaseTimingUncheckedCreateInput, "errorClass" | "errorCode"> {
  return {
    errorClass: normalizeTelemetryString(input.errorClass, 120) ?? safeErrorClass(input.error),
    errorCode: normalizeTelemetryString(input.errorCode, 120) ?? safeErrorCode(input.error)
  };
}

function workflowPhaseTimingFailureUpdateData(
  input: WorkflowPhaseTimingFailureInput,
  failedAt: Date
): Prisma.WorkflowPhaseTimingUncheckedUpdateInput {
  const errorData = workflowPhaseTimingFailureErrorData(input);

  return {
    ...workflowPhaseTimingTelemetryData({
      ...input,
      durationMs: deriveDurationMs(input, failedAt)
    }),
    status: "FAILED",
    completedAt: null,
    failedAt,
    ...errorData
  };
}

async function updateOwnedWorkflowPhaseTiming(
  client: WorkflowPhaseTimingClient,
  input: WorkflowPhaseTimingFinishInput,
  data: Prisma.WorkflowPhaseTimingUncheckedUpdateInput
): Promise<WorkflowPhaseTiming> {
  if (!input.id) {
    throw new Error("Workflow phase timing id or dedupeKey is required.");
  }

  const update = await client.workflowPhaseTiming.updateMany({
    where: {
      id: input.id,
      userId: input.userId
    },
    data
  });

  if (update.count !== 1) {
    throw new Error("Workflow phase timing was not found for the owner.");
  }

  const timing = await client.workflowPhaseTiming.findFirst({
    where: {
      id: input.id,
      userId: input.userId
    }
  });

  if (!timing) {
    throw new Error("Workflow phase timing was not found after update.");
  }

  return timing;
}

async function findWorkflowPhaseTimingByOwnerDedupeKey(
  client: WorkflowPhaseTimingClient,
  userId: string,
  dedupeKey: string
): Promise<WorkflowPhaseTiming | null> {
  return client.workflowPhaseTiming.findUnique({
    where: {
      userId_dedupeKey: {
        userId,
        dedupeKey
      }
    }
  });
}

export async function startWorkflowPhaseTiming(input: WorkflowPhaseTimingWriteInput): Promise<WorkflowPhaseTiming> {
  const client = getWorkflowPhaseTimingClient(input.client);
  const now = input.now ?? new Date();
  const dedupeKey = normalizeTelemetryString(input.dedupeKey, 240);

  if (dedupeKey) {
    try {
      return await client.workflowPhaseTiming.create({
        data: workflowPhaseTimingCreateData({ ...input, dedupeKey }, "RUNNING", now)
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      const existing = await findWorkflowPhaseTimingByOwnerDedupeKey(client, input.userId, dedupeKey);
      if (!existing) {
        throw error;
      }

      return existing;
    }
  }

  return client.workflowPhaseTiming.create({
    data: workflowPhaseTimingCreateData(input, "RUNNING", now)
  });
}

export async function completeWorkflowPhaseTiming(input: WorkflowPhaseTimingFinishInput): Promise<WorkflowPhaseTiming> {
  const client = getWorkflowPhaseTimingClient(input.client);
  const completedAt = input.now ?? new Date();
  const dedupeKey = normalizeTelemetryString(input.dedupeKey, 240);
  const data = workflowPhaseTimingCompleteUpdateData(input, completedAt);

  if (dedupeKey) {
    return client.workflowPhaseTiming.upsert({
      where: {
        userId_dedupeKey: {
          userId: input.userId,
          dedupeKey
        }
      },
      update: data,
      create: {
        ...workflowPhaseTimingCreateData({ ...input, dedupeKey }, "COMPLETED", completedAt),
        durationMs: deriveDurationMs(input, completedAt)
      }
    });
  }

  return updateOwnedWorkflowPhaseTiming(client, input, data);
}

export async function failWorkflowPhaseTiming(input: WorkflowPhaseTimingFailureInput): Promise<WorkflowPhaseTiming> {
  const client = getWorkflowPhaseTimingClient(input.client);
  const failedAt = input.now ?? new Date();
  const dedupeKey = normalizeTelemetryString(input.dedupeKey, 240);
  const data = workflowPhaseTimingFailureUpdateData(input, failedAt);

  if (dedupeKey) {
    return client.workflowPhaseTiming.upsert({
      where: {
        userId_dedupeKey: {
          userId: input.userId,
          dedupeKey
        }
      },
      update: data,
      create: {
        ...workflowPhaseTimingCreateData({ ...input, dedupeKey }, "FAILED", failedAt),
        durationMs: deriveDurationMs(input, failedAt),
        ...workflowPhaseTimingFailureErrorData(input)
      }
    });
  }

  return updateOwnedWorkflowPhaseTiming(client, input, data);
}

export async function listWorkflowPhaseTimingsForUser(
  input: WorkflowPhaseTimingQueryInput
): Promise<WorkflowPhaseTiming[]> {
  const prisma = getPrisma();
  const where: Prisma.WorkflowPhaseTimingWhereInput = {
    userId: input.userId,
    ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
    ...(input.processingRunId !== undefined ? { processingRunId: input.processingRunId } : {}),
    ...(input.checklistRunId !== undefined ? { checklistRunId: input.checklistRunId } : {}),
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    ...(input.projectRunId !== undefined ? { projectRunId: input.projectRunId } : {}),
    ...(input.projectRunDocumentId !== undefined ? { projectRunDocumentId: input.projectRunDocumentId } : {}),
    ...(input.projectDocumentId !== undefined ? { projectDocumentId: input.projectDocumentId } : {}),
    ...(input.questionId !== undefined ? { questionId: input.questionId } : {}),
    ...(input.projectMatrixCellId !== undefined ? { projectMatrixCellId: input.projectMatrixCellId } : {}),
    ...(input.phaseTypes && input.phaseTypes.length > 0 ? { phaseType: { in: [...input.phaseTypes] } } : {}),
    ...(input.statuses && input.statuses.length > 0 ? { status: { in: [...input.statuses] } } : {})
  };

  return prisma.workflowPhaseTiming.findMany({
    where,
    orderBy: [
      { startedAt: "desc" },
      { id: "desc" }
    ],
    take: normalizeTake(input.take)
  });
}
