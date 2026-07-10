import { createHash } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { requireDatabaseUrl } from "../src/lib/env";

const DEFAULT_PROJECT_ID = "cmrdl518h0000uj144gf1s8d4";
const POLL_INTERVAL_MS = 5_000;
const HEARTBEAT_EVERY_POLLS = 6;
const SLOW_RUNNING_PHASE_MS = 60_000;
const VERY_SLOW_RUNNING_PHASE_MS = 180_000;
const RECENT_TIMING_TAKE = 80;
const RECENT_RUN_TAKE = 8;
const WATCHER_PRISMA_CONNECTION_LIMIT = 1;
const POSTGRES_PROTOCOLS = new Set(["postgres:", "postgresql:"]);
const VOLATILE_HASH_KEYS = new Set(["observedAt", "runningMs", "heartbeatAgeMs", "lockedAgeMs", "elapsedMs", "durationMs"]);

type StatusBucket = {
  status: string;
  count: number;
};

type WatchState = {
  observedAt: string;
  requestedProjectId: string;
  project: {
    id: string;
    userId: string;
  } | null;
  documents: Array<{
    id: string;
    status: string;
    documentType: string;
    pageCount: number | null;
    processingRunId: string | null;
    uploadedAt: string | null;
    updatedAt: string;
    failure: SafeFailure | null;
    chunks: number;
  }>;
  stages: StageSummary[];
  attempts: AttemptSummary[];
  queue: QueueSummary;
  projectChecklistRuns: ProjectChecklistRunSummary[];
  checklistRuns: ChecklistRunSummary[];
  timings: TimingSummary;
  matrix: MatrixSummary;
  slowOrFailing: SlowOrFailingSummary;
};

type SafeFailure = {
  code?: string;
  summary: string;
};

type StageSummary = {
  documentId: string;
  processingRunId: string;
  stage: string;
  status: string;
  durationMs: number | null;
  runningMs: number | null;
  heartbeatAgeMs: number | null;
  metrics: Record<string, number | string | boolean | null>;
  failure: SafeFailure | null;
};

type AttemptSummary = {
  documentId: string;
  processingRunId: string;
  stage: string;
  attemptNumber: number;
  status: string;
  durationMs: number | null;
  metrics: Record<string, number | string | boolean | null>;
  failure: SafeFailure | null;
  createdAt: string;
};

type QueueSummary = {
  byStatus: StatusBucket[];
  entries: Array<{
    id: string;
    documentId: string;
    processingRunId: string;
    eventName: string;
    status: string;
    attempts: number;
    lockedAgeMs: number | null;
    nextAttemptAt: string | null;
    completedAt: string | null;
    failure: SafeFailure | null;
    updatedAt: string;
  }>;
};

type ProjectChecklistRunSummary = {
  id: string;
  status: string;
  totals: {
    documents: string;
    questions: string;
    findings: number;
    missingEvidence: number;
    citationSupportRate: number | null;
    averageConfidence: number | null;
  };
  elapsedMs: number;
  lockedAgeMs: number | null;
  failure: SafeFailure | null;
  documents: Array<{
    id: string;
    documentId: string;
    status: string;
    questions: string;
    findings: number;
    missingEvidence: number;
    elapsedMs: number | null;
    failure: SafeFailure | null;
  }>;
};

type ChecklistRunSummary = {
  id: string;
  documentId: string;
  status: string;
  questions: string;
  findings: number;
  missingEvidence: number;
  citationSupportRate: number | null;
  averageConfidence: number | null;
  elapsedMs: number;
  failure: SafeFailure | null;
};

type TimingSummary = {
  byStatus: StatusBucket[];
  byPhaseType: StatusBucket[];
  recent: Array<{
    id: string;
    phaseType: string;
    phaseName: string;
    status: string;
    scope: string;
    durationMs: number | null;
    runningMs: number | null;
    counts: Record<string, number>;
    provider: string | null;
    model: string | null;
    estimatedCostUsd: number | null;
    errorClass: string | null;
    errorCode: string | null;
  }>;
};

type MatrixSummary = {
  totalCells: number;
  totalEvidence: number;
  byRun: Array<{
    projectRunId: string;
    cells: number;
    evidence: number;
    documents: number;
    questions: number;
    statusBuckets: StatusBucket[];
    executionBuckets: StatusBucket[];
    reviewerBuckets: StatusBucket[];
  }>;
};

type SlowOrFailingSummary = {
  runningPhases: Array<{
    kind: string;
    id: string;
    phase: string;
    status: string;
    runningMs: number;
    provider?: string | null;
    model?: string | null;
  }>;
  failures: Array<{
    kind: string;
    id: string;
    phase: string;
    status: string;
    failure: SafeFailure | null;
  }>;
};

function getWatcherDatabaseUrl(): string {
  const databaseUrl = requireDatabaseUrl();
  let url: URL;

  try {
    url = new URL(databaseUrl);
  } catch {
    return databaseUrl;
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol)) {
    return databaseUrl;
  }

  url.searchParams.set("connection_limit", String(WATCHER_PRISMA_CONNECTION_LIMIT));
  return url.toString();
}

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: getWatcherDatabaseUrl()
    }
  }
});

function toIso(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

function elapsedMs(start: Date | null, end: Date | null, now: Date): number | null {
  if (!start) {
    return null;
  }

  return Math.max((end ?? now).getTime() - start.getTime(), 0);
}

function compactText(value: string | null): string | null {
  if (!value) {
    return null;
  }

  const singleLine = value.replace(/\s+/g, " ").trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
}

function safeFailure(reason: string | null, code?: string | null): SafeFailure | null {
  const summary = compactText(reason);
  if (!summary && !code) {
    return null;
  }

  return {
    ...(code ? { code } : {}),
    summary: summary ?? "Failure recorded without a safe summary."
  };
}

function sanitizeMetrics(metrics: Prisma.JsonValue | null): Record<string, number | string | boolean | null> {
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) {
    return {};
  }

  const allowedKeys = new Set([
    "pageCount",
    "chunkCount",
    "indexedChunkCount",
    "newlyIndexedChunkCount",
    "remainingUnembeddedChunkCount",
    "totalChunkCount",
    "sliceChunkCount",
    "detectedDocumentType",
    "confidence"
  ]);
  const sanitized: Record<string, number | string | boolean | null> = {};

  for (const [key, value] of Object.entries(metrics)) {
    if (!allowedKeys.has(key)) {
      continue;
    }

    if (typeof value === "number" || typeof value === "string" || typeof value === "boolean" || value === null) {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

function bucketRows<T extends { status: string }>(rows: readonly T[]): StatusBucket[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([status, count]) => ({ status, count }));
}

function stableStateForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableStateForHash);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !VOLATILE_HASH_KEYS.has(key))
        .map(([key, entry]) => [key, stableStateForHash(entry)])
    );
  }

  return value;
}

function hashState(state: WatchState): string {
  return createHash("sha256").update(JSON.stringify(stableStateForHash(state))).digest("hex");
}

function formatMs(value: number | null): string {
  if (value === null) {
    return "n/a";
  }

  if (value < 1_000) {
    return `${value}ms`;
  }

  return `${(value / 1_000).toFixed(1)}s`;
}

function printState(state: WatchState, changed: boolean): void {
  const prefix = changed ? "STATE" : "HEARTBEAT";
  console.log(`\n[${state.observedAt}] ${prefix} project=${state.requestedProjectId}`);
  console.log(`documents=${state.documents.length} ${JSON.stringify(bucketRows(state.documents))}`);

  for (const document of state.documents) {
    console.log(
      `doc id=${document.id} status=${document.status} type=${document.documentType} pages=${document.pageCount ?? "n/a"} run=${document.processingRunId ?? "none"} chunks=${document.chunks} uploaded=${document.uploadedAt ?? "n/a"} updated=${document.updatedAt}${document.failure ? ` failure=${JSON.stringify(document.failure)}` : ""}`
    );
  }

  if (state.stages.length > 0) {
    console.log("processing stages:");
    for (const stage of state.stages) {
      console.log(
        `  doc=${stage.documentId} run=${stage.processingRunId} stage=${stage.stage} status=${stage.status} duration=${formatMs(stage.durationMs)} running=${formatMs(stage.runningMs)} heartbeatAge=${formatMs(stage.heartbeatAgeMs)} metrics=${JSON.stringify(stage.metrics)}${stage.failure ? ` failure=${JSON.stringify(stage.failure)}` : ""}`
      );
    }
  }

  if (state.attempts.length > 0) {
    console.log("stage attempts:");
    for (const attempt of state.attempts.slice(-30)) {
      console.log(
        `  doc=${attempt.documentId} run=${attempt.processingRunId} stage=${attempt.stage} attempt=${attempt.attemptNumber} status=${attempt.status} duration=${formatMs(attempt.durationMs)} metrics=${JSON.stringify(attempt.metrics)}${attempt.failure ? ` failure=${JSON.stringify(attempt.failure)}` : ""}`
      );
    }
  }

  console.log(`queue=${JSON.stringify(state.queue.byStatus)}`);
  for (const entry of state.queue.entries) {
    console.log(
      `  outbox id=${entry.id} doc=${entry.documentId} run=${entry.processingRunId} event=${entry.eventName} status=${entry.status} attempts=${entry.attempts} lockedAge=${formatMs(entry.lockedAgeMs)} next=${entry.nextAttemptAt ?? "n/a"} completed=${entry.completedAt ?? "n/a"} updated=${entry.updatedAt}${entry.failure ? ` failure=${JSON.stringify(entry.failure)}` : ""}`
    );
  }

  for (const run of state.projectChecklistRuns) {
    console.log(
      `projectRun id=${run.id} status=${run.status} docs=${run.totals.documents} questions=${run.totals.questions} findings=${run.totals.findings} missingEvidence=${run.totals.missingEvidence} citationRate=${run.totals.citationSupportRate ?? "n/a"} avgConfidence=${run.totals.averageConfidence ?? "n/a"} elapsed=${formatMs(run.elapsedMs)} lockedAge=${formatMs(run.lockedAgeMs)}${run.failure ? ` failure=${JSON.stringify(run.failure)}` : ""}`
    );
    for (const document of run.documents) {
      console.log(
        `  runDoc id=${document.id} doc=${document.documentId} status=${document.status} questions=${document.questions} findings=${document.findings} missingEvidence=${document.missingEvidence} elapsed=${formatMs(document.elapsedMs)}${document.failure ? ` failure=${JSON.stringify(document.failure)}` : ""}`
      );
    }
  }

  for (const run of state.checklistRuns) {
    console.log(
      `checklistRun id=${run.id} doc=${run.documentId} status=${run.status} questions=${run.questions} findings=${run.findings} missingEvidence=${run.missingEvidence} citationRate=${run.citationSupportRate ?? "n/a"} avgConfidence=${run.averageConfidence ?? "n/a"} elapsed=${formatMs(run.elapsedMs)}${run.failure ? ` failure=${JSON.stringify(run.failure)}` : ""}`
    );
  }

  console.log(`timings status=${JSON.stringify(state.timings.byStatus)} phaseTypes=${JSON.stringify(state.timings.byPhaseType)}`);
  for (const timing of state.timings.recent.slice(-20)) {
    console.log(
      `  timing id=${timing.id} scope=${timing.scope} type=${timing.phaseType} phase=${timing.phaseName} status=${timing.status} duration=${formatMs(timing.durationMs)} running=${formatMs(timing.runningMs)} provider=${timing.provider ?? "n/a"} model=${timing.model ?? "n/a"} cost=${timing.estimatedCostUsd ?? "n/a"} counts=${JSON.stringify(timing.counts)}${timing.errorClass || timing.errorCode ? ` errorClass=${timing.errorClass ?? "n/a"} errorCode=${timing.errorCode ?? "n/a"}` : ""}`
    );
  }

  console.log(`matrix cells=${state.matrix.totalCells} evidence=${state.matrix.totalEvidence}`);
  for (const run of state.matrix.byRun) {
    console.log(
      `  matrixRun=${run.projectRunId} cells=${run.cells} evidence=${run.evidence} documents=${run.documents} questions=${run.questions} status=${JSON.stringify(run.statusBuckets)} execution=${JSON.stringify(run.executionBuckets)} reviewer=${JSON.stringify(run.reviewerBuckets)}`
    );
  }

  if (state.slowOrFailing.runningPhases.length > 0 || state.slowOrFailing.failures.length > 0) {
    console.log("slow/failing:");
    for (const phase of state.slowOrFailing.runningPhases) {
      console.log(
        `  slow kind=${phase.kind} id=${phase.id} phase=${phase.phase} status=${phase.status} running=${formatMs(phase.runningMs)} provider=${phase.provider ?? "n/a"} model=${phase.model ?? "n/a"}`
      );
    }
    for (const failure of state.slowOrFailing.failures) {
      console.log(
        `  failed kind=${failure.kind} id=${failure.id} phase=${failure.phase} status=${failure.status} failure=${JSON.stringify(failure.failure)}`
      );
    }
  }
}

function countString(completed: number, total: number): string {
  return `${completed}/${total}`;
}

function timingScope(timing: {
  documentId: string | null;
  processingRunId: string | null;
  checklistRunId: string | null;
  projectRunId: string | null;
  projectRunDocumentId: string | null;
  projectMatrixCellId: string | null;
}): string {
  if (timing.projectMatrixCellId) {
    return `matrixCell:${timing.projectMatrixCellId}`;
  }

  if (timing.projectRunDocumentId) {
    return `projectRunDocument:${timing.projectRunDocumentId}`;
  }

  if (timing.projectRunId) {
    return `projectRun:${timing.projectRunId}`;
  }

  if (timing.checklistRunId) {
    return `checklistRun:${timing.checklistRunId}`;
  }

  if (timing.processingRunId) {
    return `processingRun:${timing.processingRunId}`;
  }

  if (timing.documentId) {
    return `document:${timing.documentId}`;
  }

  return "unknown";
}

async function collectState(projectId: string): Promise<WatchState> {
  const now = new Date();
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      userId: true
    }
  });

  const projectDocuments = await prisma.projectDocument.findMany({
    where: { projectId },
    orderBy: { createdAt: "asc" },
    select: {
      document: {
        select: {
          id: true,
          status: true,
          documentType: true,
          pageCount: true,
          processingRunId: true,
          uploadCompletedAt: true,
          updatedAt: true,
          failureReason: true,
          _count: {
            select: {
              chunks: true
            }
          }
        }
      }
    }
  });

  const documentIds = projectDocuments.map((row) => row.document.id);
  const processingRunIds = projectDocuments
    .map((row) => row.document.processingRunId)
    .filter((value): value is string => Boolean(value));

  const [
    stages,
    attempts,
    queueEntries,
    projectChecklistRuns,
    checklistRuns,
    timings,
    matrixCells,
    matrixEvidence
  ] = await Promise.all([
    documentIds.length === 0
      ? []
      : prisma.documentProcessingStage.findMany({
          where: { documentId: { in: documentIds } },
          orderBy: [
            { documentId: "asc" },
            { processingRunId: "asc" },
            { createdAt: "asc" }
          ],
          select: {
            documentId: true,
            processingRunId: true,
            stage: true,
            status: true,
            metrics: true,
            failureReason: true,
            startedAt: true,
            completedAt: true,
            failedAt: true,
            heartbeatAt: true
          }
        }),
    documentIds.length === 0
      ? []
      : prisma.documentProcessingStageAttempt.findMany({
          where: { documentId: { in: documentIds } },
          orderBy: [
            { documentId: "asc" },
            { processingRunId: "asc" },
            { createdAt: "asc" }
          ],
          select: {
            documentId: true,
            processingRunId: true,
            stage: true,
            attemptNumber: true,
            status: true,
            metrics: true,
            failureReason: true,
            failureCode: true,
            durationMs: true,
            createdAt: true
          }
        }),
    documentIds.length === 0
      ? []
      : prisma.documentProcessingQueueOutbox.findMany({
          where: { documentId: { in: documentIds } },
          orderBy: [
            { createdAt: "asc" },
            { id: "asc" }
          ],
          select: {
            id: true,
            documentId: true,
            processingRunId: true,
            eventName: true,
            status: true,
            attempts: true,
            lockedAt: true,
            nextAttemptAt: true,
            completedAt: true,
            lastError: true,
            updatedAt: true
          }
        }),
    prisma.projectChecklistRun.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: RECENT_RUN_TAKE,
      select: {
        id: true,
        status: true,
        failureReason: true,
        totalDocuments: true,
        completedDocuments: true,
        failedDocuments: true,
        totalQuestions: true,
        completedQuestions: true,
        verifiedFindingCount: true,
        missingEvidenceCount: true,
        citationSupportRate: true,
        averageConfidence: true,
        startedAt: true,
        completedAt: true,
        failedAt: true,
        lockedAt: true,
        documents: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            documentId: true,
            status: true,
            failureReason: true,
            totalQuestions: true,
            completedQuestions: true,
            verifiedFindingCount: true,
            missingEvidenceCount: true,
            startedAt: true,
            completedAt: true,
            failedAt: true
          }
        }
      }
    }),
    documentIds.length === 0
      ? []
      : prisma.checklistRun.findMany({
          where: { documentId: { in: documentIds } },
          orderBy: { createdAt: "desc" },
          take: RECENT_RUN_TAKE * Math.max(documentIds.length, 1),
          select: {
            id: true,
            documentId: true,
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
            failedAt: true
          }
        }),
    prisma.workflowPhaseTiming.findMany({
      where: {
        OR: [
          { projectId },
          ...(documentIds.length > 0 ? [{ documentId: { in: documentIds } }] : []),
          ...(processingRunIds.length > 0 ? [{ processingRunId: { in: processingRunIds } }] : [])
        ]
      },
      orderBy: [
        { startedAt: "asc" },
        { id: "asc" }
      ],
      take: RECENT_TIMING_TAKE,
      select: {
        id: true,
        documentId: true,
        processingRunId: true,
        checklistRunId: true,
        projectRunId: true,
        projectRunDocumentId: true,
        projectMatrixCellId: true,
        phaseType: true,
        phaseName: true,
        status: true,
        startedAt: true,
        completedAt: true,
        failedAt: true,
        durationMs: true,
        inputCount: true,
        outputCount: true,
        cacheCreationInputTokens: true,
        cacheReadInputTokens: true,
        retrievedChunkCount: true,
        citationCount: true,
        findingCount: true,
        documentCount: true,
        questionCount: true,
        provider: true,
        model: true,
        estimatedCostUsd: true,
        errorClass: true,
        errorCode: true
      }
    }),
    prisma.projectMatrixCell.findMany({
      where: { projectId },
      select: {
        id: true,
        projectRunId: true,
        documentId: true,
        questionId: true,
        status: true,
        executionStatus: true,
        reviewerStatus: true
      }
    }),
    prisma.projectMatrixCellEvidence.findMany({
      where: { projectId },
      select: {
        id: true,
        projectRunId: true,
        cellId: true
      }
    })
  ]);

  const evidenceCountByRun = new Map<string, number>();
  for (const evidence of matrixEvidence) {
    evidenceCountByRun.set(evidence.projectRunId, (evidenceCountByRun.get(evidence.projectRunId) ?? 0) + 1);
  }

  const matrixRunIds = [...new Set(matrixCells.map((cell) => cell.projectRunId))].sort();
  const matrixByRun = matrixRunIds.map((projectRunId) => {
    const cells = matrixCells.filter((cell) => cell.projectRunId === projectRunId);
    return {
      projectRunId,
      cells: cells.length,
      evidence: evidenceCountByRun.get(projectRunId) ?? 0,
      documents: new Set(cells.map((cell) => cell.documentId)).size,
      questions: new Set(cells.map((cell) => cell.questionId)).size,
      statusBuckets: bucketRows(cells.map((cell) => ({ status: cell.status }))),
      executionBuckets: bucketRows(cells.map((cell) => ({ status: cell.executionStatus }))),
      reviewerBuckets: bucketRows(cells.map((cell) => ({ status: cell.reviewerStatus })))
    };
  });

  const stageSummaries: StageSummary[] = stages.map((stage) => ({
    documentId: stage.documentId,
    processingRunId: stage.processingRunId,
    stage: stage.stage,
    status: stage.status,
    durationMs: elapsedMs(stage.startedAt, stage.completedAt ?? stage.failedAt, now),
    runningMs: stage.status === "RUNNING" ? elapsedMs(stage.startedAt, null, now) : null,
    heartbeatAgeMs: stage.heartbeatAt ? elapsedMs(stage.heartbeatAt, null, now) : null,
    metrics: sanitizeMetrics(stage.metrics),
    failure: safeFailure(stage.failureReason)
  }));

  const attemptSummaries: AttemptSummary[] = attempts.map((attempt) => ({
    documentId: attempt.documentId,
    processingRunId: attempt.processingRunId,
    stage: attempt.stage,
    attemptNumber: attempt.attemptNumber,
    status: attempt.status,
    durationMs: attempt.durationMs,
    metrics: sanitizeMetrics(attempt.metrics),
    failure: safeFailure(attempt.failureReason, attempt.failureCode),
    createdAt: attempt.createdAt.toISOString()
  }));

  const timingRows = timings.map((timing) => {
    const counts: Record<string, number> = {};
    for (const [key, value] of Object.entries({
      input: timing.inputCount,
      output: timing.outputCount,
      cacheCreate: timing.cacheCreationInputTokens,
      cacheRead: timing.cacheReadInputTokens,
      retrievedChunks: timing.retrievedChunkCount,
      citations: timing.citationCount,
      findings: timing.findingCount,
      documents: timing.documentCount,
      questions: timing.questionCount
    })) {
      if (typeof value === "number") {
        counts[key] = value;
      }
    }

    return {
      id: timing.id,
      phaseType: timing.phaseType,
      phaseName: timing.phaseName,
      status: timing.status,
      scope: timingScope(timing),
      durationMs: timing.durationMs,
      runningMs: timing.status === "RUNNING" ? elapsedMs(timing.startedAt, null, now) : null,
      counts,
      provider: timing.provider,
      model: timing.model,
      estimatedCostUsd: timing.estimatedCostUsd,
      errorClass: timing.errorClass,
      errorCode: timing.errorCode
    };
  });

  const runningStages = stageSummaries
    .filter((stage) => (stage.runningMs ?? 0) >= SLOW_RUNNING_PHASE_MS)
    .map((stage) => ({
      kind: "processing-stage",
      id: `${stage.documentId}:${stage.processingRunId}:${stage.stage}`,
      phase: stage.stage,
      status: stage.status,
      runningMs: stage.runningMs ?? 0
    }));
  const runningTimings = timingRows
    .filter((timing) => (timing.runningMs ?? 0) >= VERY_SLOW_RUNNING_PHASE_MS)
    .map((timing) => ({
      kind: "workflow-timing",
      id: timing.id,
      phase: `${timing.phaseType}:${timing.phaseName}`,
      status: timing.status,
      runningMs: timing.runningMs ?? 0,
      provider: timing.provider,
      model: timing.model
    }));
  const failedStages = stageSummaries
    .filter((stage) => stage.status === "FAILED")
    .map((stage) => ({
      kind: "processing-stage",
      id: `${stage.documentId}:${stage.processingRunId}:${stage.stage}`,
      phase: stage.stage,
      status: stage.status,
      failure: stage.failure
    }));
  const failedAttempts = attemptSummaries
    .filter((attempt) => attempt.status === "FAILED")
    .map((attempt) => ({
      kind: "processing-attempt",
      id: `${attempt.documentId}:${attempt.processingRunId}:${attempt.stage}:${attempt.attemptNumber}`,
      phase: attempt.stage,
      status: attempt.status,
      failure: attempt.failure
    }));
  const failedTimings = timingRows
    .filter((timing) => timing.status === "FAILED")
    .map((timing) => ({
      kind: "workflow-timing",
      id: timing.id,
      phase: `${timing.phaseType}:${timing.phaseName}`,
      status: timing.status,
      failure: safeFailure(null, timing.errorCode ?? timing.errorClass)
    }));

  return {
    observedAt: now.toISOString(),
    requestedProjectId: projectId,
    project,
    documents: projectDocuments.map((row) => ({
      id: row.document.id,
      status: row.document.status,
      documentType: row.document.documentType,
      pageCount: row.document.pageCount,
      processingRunId: row.document.processingRunId,
      uploadedAt: toIso(row.document.uploadCompletedAt),
      updatedAt: row.document.updatedAt.toISOString(),
      failure: safeFailure(row.document.failureReason),
      chunks: row.document._count.chunks
    })),
    stages: stageSummaries,
    attempts: attemptSummaries,
    queue: {
      byStatus: bucketRows(queueEntries),
      entries: queueEntries.map((entry) => ({
        id: entry.id,
        documentId: entry.documentId,
        processingRunId: entry.processingRunId,
        eventName: entry.eventName,
        status: entry.status,
        attempts: entry.attempts,
        lockedAgeMs: entry.lockedAt ? elapsedMs(entry.lockedAt, null, now) : null,
        nextAttemptAt: toIso(entry.nextAttemptAt),
        completedAt: toIso(entry.completedAt),
        failure: safeFailure(entry.lastError),
        updatedAt: entry.updatedAt.toISOString()
      }))
    },
    projectChecklistRuns: projectChecklistRuns.map((run) => ({
      id: run.id,
      status: run.status,
      totals: {
        documents: `${run.completedDocuments}/${run.totalDocuments} failed=${run.failedDocuments}`,
        questions: countString(run.completedQuestions, run.totalQuestions),
        findings: run.verifiedFindingCount,
        missingEvidence: run.missingEvidenceCount,
        citationSupportRate: run.citationSupportRate,
        averageConfidence: run.averageConfidence
      },
      elapsedMs: elapsedMs(run.startedAt, run.completedAt ?? run.failedAt, now) ?? 0,
      lockedAgeMs: run.lockedAt ? elapsedMs(run.lockedAt, null, now) : null,
      failure: safeFailure(run.failureReason),
      documents: run.documents.map((document) => ({
        id: document.id,
        documentId: document.documentId,
        status: document.status,
        questions: countString(document.completedQuestions, document.totalQuestions),
        findings: document.verifiedFindingCount,
        missingEvidence: document.missingEvidenceCount,
        elapsedMs: elapsedMs(document.startedAt, document.completedAt ?? document.failedAt, now),
        failure: safeFailure(document.failureReason)
      }))
    })),
    checklistRuns: checklistRuns.map((run) => ({
      id: run.id,
      documentId: run.documentId,
      status: run.status,
      questions: countString(run.completedQuestions, run.totalQuestions),
      findings: run.verifiedFindingCount,
      missingEvidence: run.missingEvidenceCount,
      citationSupportRate: run.citationSupportRate,
      averageConfidence: run.averageConfidence,
      elapsedMs: elapsedMs(run.startedAt, run.completedAt ?? run.failedAt, now) ?? 0,
      failure: safeFailure(run.failureReason)
    })),
    timings: {
      byStatus: bucketRows(timingRows),
      byPhaseType: bucketRows(timingRows.map((timing) => ({ status: timing.phaseType }))),
      recent: timingRows
    },
    matrix: {
      totalCells: matrixCells.length,
      totalEvidence: matrixEvidence.length,
      byRun: matrixByRun
    },
    slowOrFailing: {
      runningPhases: [...runningStages, ...runningTimings],
      failures: [...failedStages, ...failedAttempts, ...failedTimings]
    }
  };
}

async function main(): Promise<void> {
  const projectId = process.argv[2] ?? DEFAULT_PROJECT_ID;
  let lastHash: string | null = null;
  let pollCount = 0;

  console.log(`Watching project=${projectId} intervalMs=${POLL_INTERVAL_MS}`);

  for (;;) {
    try {
      const state = await collectState(projectId);
      const currentHash = hashState({
        ...state,
        observedAt: ""
      });
      const changed = currentHash !== lastHash;
      pollCount += 1;

      if (changed || pollCount % HEARTBEAT_EVERY_POLLS === 0) {
        printState(state, changed);
      }

      lastHash = currentHash;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown watcher error";
      console.error(`[${new Date().toISOString()}] WATCHER_ERROR summary=${JSON.stringify(compactText(message))}`);
      console.error(error);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

process.on("SIGINT", () => {
  void prisma.$disconnect().finally(() => {
    process.exit(0);
  });
});

void main();
