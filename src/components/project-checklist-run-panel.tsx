"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Play, RotateCw } from "lucide-react";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { useAdaptivePolling } from "@/lib/client/adaptive-polling";
import type {
  ProjectChecklistRunDetails,
  ProjectChecklistRunDocumentDetails,
  ProjectChecklistRunListResponse,
  ProjectChecklistRunTimingResponse,
  ProjectRunState,
  RunProjectChecklistResponse,
  RunTimingWaterfallItem
} from "@/types/api";

type ProjectChecklistRunPanelProps = {
  documentCount: number;
  initialRuns: ProjectChecklistRunDetails[];
  notReadyDocumentCount?: number;
  projectId: string;
  refreshOnMount?: boolean;
  showOperationalTelemetry?: boolean;
  sourcesPanel?: ReactNode;
};

type ProjectToolsTab = "checklist" | "history" | "sources";

type ProjectDocumentReadinessItem = {
  id: string;
  displayName: string;
  fileName: string;
  status: string;
  processingState: {
    currentStage: string;
    stageStatus: string;
    stalled: boolean;
    message: string;
    progress: {
      totalChunks: number;
      indexedChunks: number;
      pageCount: number | null;
      percent: number;
    };
  };
};

type ProjectDocumentReadinessResponse = {
  documents: ProjectDocumentReadinessItem[];
  totalCount: number;
};

const PROJECT_RUN_STATUSES = new Set<ProjectChecklistRunDetails["status"]>(["RUNNING", "COMPLETED", "FAILED"]);
const PROJECT_RUN_DOCUMENT_STATUSES = new Set<ProjectChecklistRunDocumentDetails["status"]>([
  "QUEUED",
  "STARTING_CHECKLIST",
  "RUNNING_CHECKLIST",
  "CHECKLIST_COMPLETED",
  "MATRIX_PERSISTING",
  "COMPLETED",
  "FAILED"
]);
const PROJECT_RUN_STATES = new Set<ProjectRunState>(["pending", "processing", "complete", "failed", "partial"]);
const TIMING_STATUSES = new Set(["RUNNING", "COMPLETED", "FAILED"]);
const POLL_BASE_INTERVAL_MS = 2_500;
const POLL_MAX_INTERVAL_MS = 30_000;
const RUN_POLL_BASE_INTERVAL_MS = 1_500;
const RUN_POLL_MAX_INTERVAL_MS = 5_000;
const STALE_PENDING_RUN_RETRY_MS = 60_000;
const TRANSIENT_GET_RETRY_DELAY_MS = 250;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumberOrNull(value: unknown): value is number | null {
  return typeof value === "number" || value === null;
}

function isStringOrNull(value: unknown): value is string | null {
  return typeof value === "string" || value === null;
}

function isProjectChecklistRunStatus(value: unknown): value is ProjectChecklistRunDetails["status"] {
  return typeof value === "string" && PROJECT_RUN_STATUSES.has(value as ProjectChecklistRunDetails["status"]);
}

function isProjectChecklistRunDocumentStatus(value: unknown): value is ProjectChecklistRunDocumentDetails["status"] {
  return typeof value === "string" && PROJECT_RUN_DOCUMENT_STATUSES.has(value as ProjectChecklistRunDocumentDetails["status"]);
}

function isProjectRunState(value: unknown): value is ProjectRunState {
  return typeof value === "string" && PROJECT_RUN_STATES.has(value as ProjectRunState);
}

function isProjectChecklistRunDocumentDetails(value: unknown): value is ProjectChecklistRunDocumentDetails {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.projectRunId === "string" &&
    typeof value.projectId === "string" &&
    typeof value.documentId === "string" &&
    (typeof value.fileName === "string" || value.fileName === undefined) &&
    (typeof value.displayName === "string" || value.displayName === undefined) &&
    isStringOrNull(value.projectDocumentId) &&
    isStringOrNull(value.documentRunId) &&
    isProjectChecklistRunDocumentStatus(value.status) &&
    isProjectRunState(value.runState) &&
    isStringOrNull(value.failureReason) &&
    typeof value.totalQuestions === "number" &&
    typeof value.completedQuestions === "number" &&
    typeof value.verifiedFindingCount === "number" &&
    typeof value.missingEvidenceCount === "number" &&
    isNumberOrNull(value.citationSupportRate) &&
    isNumberOrNull(value.averageConfidence) &&
    isStringOrNull(value.startedAt) &&
    isStringOrNull(value.completedAt) &&
    isStringOrNull(value.failedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isProjectChecklistRunDetails(value: unknown): value is ProjectChecklistRunDetails {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    typeof value.templateId === "string" &&
    typeof value.templateKey === "string" &&
    typeof value.templateName === "string" &&
    typeof value.templateVersion === "number" &&
    isProjectChecklistRunStatus(value.status) &&
    isProjectRunState(value.runState) &&
    isStringOrNull(value.failureReason) &&
    typeof value.totalDocuments === "number" &&
    typeof value.completedDocuments === "number" &&
    typeof value.failedDocuments === "number" &&
    typeof value.totalQuestions === "number" &&
    typeof value.completedQuestions === "number" &&
    typeof value.verifiedFindingCount === "number" &&
    typeof value.missingEvidenceCount === "number" &&
    isNumberOrNull(value.citationSupportRate) &&
    isNumberOrNull(value.averageConfidence) &&
    typeof value.startedAt === "string" &&
    isStringOrNull(value.completedAt) &&
    isStringOrNull(value.failedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    Array.isArray(value.documents) &&
    value.documents.every(isProjectChecklistRunDocumentDetails)
  );
}

function isProjectChecklistRunListResponse(value: unknown): value is ProjectChecklistRunListResponse {
  return isObject(value) && typeof value.projectId === "string" && Array.isArray(value.runs) && value.runs.every(isProjectChecklistRunDetails);
}

function isProjectDocumentReadinessItem(value: unknown): value is ProjectDocumentReadinessItem {
  if (!isObject(value) || !isObject(value.processingState) || !isObject(value.processingState.progress)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.displayName === "string" &&
    typeof value.fileName === "string" &&
    typeof value.status === "string" &&
    typeof value.processingState.currentStage === "string" &&
    typeof value.processingState.stageStatus === "string" &&
    typeof value.processingState.stalled === "boolean" &&
    typeof value.processingState.message === "string" &&
    typeof value.processingState.progress.totalChunks === "number" &&
    typeof value.processingState.progress.indexedChunks === "number" &&
    isNumberOrNull(value.processingState.progress.pageCount) &&
    typeof value.processingState.progress.percent === "number"
  );
}

function isProjectDocumentReadinessResponse(value: unknown): value is ProjectDocumentReadinessResponse {
  return (
    isObject(value) &&
    Array.isArray(value.documents) &&
    value.documents.every(isProjectDocumentReadinessItem) &&
    typeof value.totalCount === "number"
  );
}

function isRunProjectChecklistResponse(value: unknown): value is RunProjectChecklistResponse {
  return (
    isObject(value) &&
    typeof value.projectId === "string" &&
    typeof value.queued === "boolean" &&
    typeof value.reused === "boolean" &&
    isProjectChecklistRunDetails(value.run)
  );
}

function isRunTimingWaterfallItem(value: unknown): value is RunTimingWaterfallItem {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.phaseType === "string" &&
    typeof value.phaseName === "string" &&
    typeof value.status === "string" &&
    TIMING_STATUSES.has(value.status) &&
    typeof value.startedAt === "string" &&
    isStringOrNull(value.completedAt) &&
    isStringOrNull(value.failedAt) &&
    isStringOrNull(value.projectRunDocumentId) &&
    isNumberOrNull(value.durationMs) &&
    isNumberOrNull(value.inputCount) &&
    isNumberOrNull(value.outputCount) &&
    isNumberOrNull(value.cacheCreationInputTokens) &&
    isNumberOrNull(value.cacheReadInputTokens) &&
    isNumberOrNull(value.estimatedCostUsd) &&
    isNumberOrNull(value.retrievedChunkCount) &&
    isNumberOrNull(value.citationCount) &&
    isNumberOrNull(value.findingCount) &&
    isNumberOrNull(value.documentCount) &&
    isNumberOrNull(value.questionCount) &&
    isStringOrNull(value.provider) &&
    isStringOrNull(value.model) &&
    isStringOrNull(value.errorClass) &&
    isStringOrNull(value.errorCode)
  );
}

function isProjectChecklistRunTimingResponse(value: unknown): value is ProjectChecklistRunTimingResponse {
  return (
    isObject(value) &&
    typeof value.projectId === "string" &&
    typeof value.runId === "string" &&
    typeof value.status === "string" &&
    typeof value.startedAt === "string" &&
    isStringOrNull(value.completedAt) &&
    isStringOrNull(value.failedAt) &&
    typeof value.runElapsedMs === "number" &&
    typeof value.recordedDurationMs === "number" &&
    typeof value.phaseCount === "number" &&
    typeof value.runningPhaseCount === "number" &&
    typeof value.completedPhaseCount === "number" &&
    typeof value.failedPhaseCount === "number" &&
    typeof value.totalDocuments === "number" &&
    typeof value.completedDocuments === "number" &&
    typeof value.failedDocuments === "number" &&
    Array.isArray(value.waterfall) &&
    value.waterfall.every(isRunTimingWaterfallItem)
  );
}

function isProjectDocumentChecklistReady(document: ProjectDocumentReadinessItem): boolean {
  const progress = document.processingState.progress;

  return document.status === "EXTRACTED" && progress.totalChunks > 0 && progress.indexedChunks === progress.totalChunks;
}

function countUnreadyProjectDocuments(documentList: ProjectDocumentReadinessResponse): number {
  const unknownDocumentCount = Math.max(documentList.totalCount - documentList.documents.length, 0);
  const unreadyVisibleDocumentCount = documentList.documents.filter((document) => !isProjectDocumentChecklistReady(document)).length;

  return unknownDocumentCount + unreadyVisibleDocumentCount;
}

function formatReadinessStageLabel(document: ProjectDocumentReadinessItem): string {
  const processingState = document.processingState;

  if (isProjectDocumentChecklistReady(document)) {
    return "Ready";
  }

  if (processingState.stalled) {
    return "Stalled";
  }

  if (processingState.stageStatus === "FAILED" || document.status === "FAILED") {
    return "Failed";
  }

  if (processingState.currentStage === "QUEUED") {
    return "Queued";
  }

  if (processingState.currentStage === "TEXT_EXTRACTION") {
    return "Extracting";
  }

  if (processingState.currentStage === "CHUNKING") {
    return "Chunking";
  }

  if (processingState.currentStage === "EMBEDDING_INDEXING") {
    return "Indexing";
  }

  if (processingState.currentStage === "METADATA_EXTRACTION") {
    return "Metadata";
  }

  return document.status.charAt(0) + document.status.slice(1).toLowerCase();
}

function formatReadinessDetail(document: ProjectDocumentReadinessItem): string {
  const progress = document.processingState.progress;

  if (progress.totalChunks > 0) {
    return `${progress.indexedChunks}/${progress.totalChunks} chunks indexed`;
  }

  if (typeof progress.pageCount === "number" && progress.pageCount > 0) {
    return `${progress.pageCount} page${progress.pageCount === 1 ? "" : "s"} parsed`;
  }

  return document.processingState.message;
}

function mergeRun(runs: ProjectChecklistRunDetails[], run: ProjectChecklistRunDetails): ProjectChecklistRunDetails[] {
  const remainingRuns = runs.filter((candidate) => candidate.id !== run.id);
  return [run, ...remainingRuns].slice(0, 5);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "Recently";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function formatRunTitle(run: ProjectChecklistRunDetails): string {
  if (run.runState === "pending") {
    return `Pending ${run.totalDocuments} document${run.totalDocuments === 1 ? "" : "s"}`;
  }

  if (run.runState === "processing") {
    return `${run.completedDocuments}/${run.totalDocuments} documents complete`;
  }

  if (run.runState === "complete") {
    return `Completed ${run.completedDocuments}/${run.totalDocuments} documents`;
  }

  if (run.runState === "partial") {
    return `Partial: ${run.completedDocuments}/${run.totalDocuments} documents complete`;
  }

  return `Failed after ${run.completedDocuments}/${run.totalDocuments} documents`;
}

function formatRunSummary(run: ProjectChecklistRunDetails): string {
  if (run.runState === "failed") {
    return run.failureReason ?? "Project checklist run failed.";
  }

  if (run.runState === "pending") {
    return `${run.totalQuestions} planned checks are queued across project documents.`;
  }

  if (run.runState === "processing") {
    return `${run.completedQuestions}/${run.totalQuestions} checks complete across project documents.`;
  }

  if (run.runState === "partial") {
    const failure = run.failureReason ? ` ${run.failureReason}` : "";
    return `${run.completedQuestions}/${run.totalQuestions} checks generated before the run stopped.${failure}`;
  }

  return `${run.verifiedFindingCount} citation-supported findings, ${run.missingEvidenceCount} evidence gaps.`;
}

function formatDuration(ms: number): string {
  if (ms < 1_000) {
    return `${ms}ms`;
  }

  const seconds = ms / 1_000;
  if (seconds < 60) {
    return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return `${minutes}m ${remainingSeconds}s`;
}

function formatTokenCount(tokens: number): string {
  if (tokens < 1_000) {
    return `${tokens}`;
  }

  if (tokens < 1_000_000) {
    return `${(tokens / 1_000).toFixed(tokens < 10_000 ? 1 : 0)}K`;
  }

  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

function formatCostUsd(costUsd: number): string {
  if (costUsd < 0.01) {
    return `$${costUsd.toFixed(4)}`;
  }

  return `$${costUsd.toFixed(2)}`;
}

function timingStartedAtMs(timing: RunTimingWaterfallItem): number {
  const parsed = Date.parse(timing.startedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function timingPhaseLabel(phaseName: string): string | null {
  if (phaseName === "project_queue_wait") {
    return "Queued for checklist";
  }

  if (phaseName === "project_document_claim_wait") {
    return "Starting checklist";
  }

  if (phaseName === "context_selection") {
    return "Selecting evidence";
  }

  if (phaseName === "retrieval_batch") {
    return "Retrieving evidence";
  }

  if (phaseName === "model_document_checklist_batch" || phaseName === "provider_latency") {
    return "Analyzing with model";
  }

  if (phaseName === "citation_support_batch") {
    return "Verifying citations";
  }

  if (phaseName === "finding_persistence_batch") {
    return "Saving findings";
  }

  if (phaseName === "matrix_persistence") {
    return "Saving matrix cells";
  }

  return null;
}

function documentActivePhaseLabel(
  document: ProjectChecklistRunDocumentDetails,
  timing: ProjectChecklistRunTimingResponse | null
): string | null {
  if (!timing) {
    return null;
  }

  const documentTimingRows = timing.waterfall
    .filter((item) => item.projectRunDocumentId === document.id)
    .sort((first, second) => timingStartedAtMs(first) - timingStartedAtMs(second));

  const runningLabel = documentTimingRows
    .filter((item) => item.status === "RUNNING")
    .map((item) => timingPhaseLabel(item.phaseName))
    .filter((label): label is string => label !== null)
    .at(-1);

  if (runningLabel) {
    return runningLabel;
  }

  return documentTimingRows
    .filter((item) => item.status === "COMPLETED")
    .map((item) => timingPhaseLabel(item.phaseName))
    .filter((label): label is string => label !== null)
    .at(-1) ?? null;
}

function projectActivePhaseLabel(timing: ProjectChecklistRunTimingResponse | null): string | null {
  if (!timing) {
    return null;
  }

  const runningLabels = timing.waterfall
    .filter((item) => item.status === "RUNNING")
    .sort((first, second) => timingStartedAtMs(first) - timingStartedAtMs(second))
    .map((item) => timingPhaseLabel(item.phaseName))
    .filter((label): label is string => label !== null);

  return runningLabels.at(-1) ?? null;
}

function documentStatusLabel(
  document: ProjectChecklistRunDocumentDetails,
  timing: ProjectChecklistRunTimingResponse | null
): string {
  if (document.status === "QUEUED") {
    return "Queued";
  }

  if (document.status === "STARTING_CHECKLIST") {
    return documentActivePhaseLabel(document, timing) ?? "Starting checklist";
  }

  if (document.status === "RUNNING_CHECKLIST") {
    const phaseLabel = documentActivePhaseLabel(document, timing);
    if (phaseLabel && document.completedQuestions === 0) {
      return phaseLabel;
    }

    return `${document.completedQuestions}/${document.totalQuestions} checks persisted`;
  }

  if (document.status === "CHECKLIST_COMPLETED") {
    return "Saving checklist output";
  }

  if (document.status === "MATRIX_PERSISTING") {
    return "Saving matrix cells";
  }

  if (document.status === "COMPLETED") {
    return `${document.completedQuestions}/${document.totalQuestions} checks complete`;
  }

  return document.failureReason ?? "Failed";
}

function documentDisplayName(document: ProjectChecklistRunDocumentDetails, index: number): string {
  if (typeof document.displayName === "string" && document.displayName.trim().length > 0) {
    return document.displayName.trim();
  }

  if (typeof document.fileName === "string" && document.fileName.trim().length > 0) {
    return document.fileName.trim();
  }

  return `Document ${index + 1}`;
}

function summarizeTiming(timing: ProjectChecklistRunTimingResponse | null): {
  capacityWaitMs: number;
  modelLatencyMs: number;
  retryCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  estimatedCostUsd: number;
} {
  if (!timing) {
    return {
      capacityWaitMs: 0,
      modelLatencyMs: 0,
      retryCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheTokens: 0,
      estimatedCostUsd: 0
    };
  }

  return timing.waterfall.reduce((summary, item) => {
    if (item.phaseName === "provider_slot_wait") {
      summary.capacityWaitMs += item.durationMs ?? 0;
    } else if (item.phaseName === "provider_latency") {
      summary.modelLatencyMs += item.durationMs ?? 0;
      summary.inputTokens += item.inputCount ?? 0;
      summary.outputTokens += item.outputCount ?? 0;
      summary.cacheTokens += (item.cacheCreationInputTokens ?? 0) + (item.cacheReadInputTokens ?? 0);
      summary.estimatedCostUsd += item.estimatedCostUsd ?? 0;
    } else if (item.phaseName === "provider_retry_count") {
      summary.retryCount += item.inputCount ?? 0;
    }

    return summary;
  }, {
    capacityWaitMs: 0,
    modelLatencyMs: 0,
    retryCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheTokens: 0,
    estimatedCostUsd: 0
  });
}

function statusClasses(state: ProjectRunState): string {
  if (state === "complete") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (state === "failed") {
    return "border-red-200 bg-red-50 text-red-700";
  }

  if (state === "partial") {
    return "border-amber-200 bg-amber-50 text-amber-800";
  }

  if (state === "pending") {
    return "border-stone-200 bg-stone-50 text-stone-700";
  }

  return "border-sky-200 bg-sky-50 text-sky-700";
}

function statusIcon(state: ProjectRunState): JSX.Element {
  if (state === "complete") {
    return <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />;
  }

  if (state === "failed" || state === "partial") {
    return <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />;
  }

  return <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />;
}

function statusLabel(state: ProjectRunState): string {
  if (state === "complete") {
    return "Complete";
  }

  if (state === "failed") {
    return "Failed";
  }

  if (state === "partial") {
    return "Partial";
  }

  if (state === "processing") {
    return "Processing";
  }

  return "Pending";
}

function getTimestampMs(value: string): number | null {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isStalePendingRun(run: ProjectChecklistRunDetails | null, nowMs: number): boolean {
  if (!run || run.runState !== "pending") {
    return false;
  }

  const updatedAtMs = getTimestampMs(run.updatedAt);
  if (updatedAtMs === null || nowMs - updatedAtMs < STALE_PENDING_RUN_RETRY_MS) {
    return false;
  }

  return (
    run.completedDocuments === 0 &&
    run.failedDocuments === 0 &&
    run.completedQuestions === 0 &&
    run.verifiedFindingCount === 0 &&
    run.missingEvidenceCount === 0 &&
    run.documents.every((document) => (
      document.documentRunId === null &&
      document.completedQuestions === 0 &&
      document.verifiedFindingCount === 0 &&
      document.missingEvidenceCount === 0
    ))
  );
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error("Project checklist response was not valid JSON.");
  }
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, delayMs);
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function readGetJsonWithRetry(url: string, options: { signal?: AbortSignal } = {}): Promise<unknown> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const payload = await fetch(url, {
        cache: "no-store",
        method: "GET",
        signal: options.signal
      }).then(readJson);

      if (!isApiErrorResponse(payload) || payload.code !== "INTERNAL_ERROR") {
        return payload;
      }

      lastError = new Error(payload.error);
    } catch (error) {
      lastError = error;
    }

    if (attempt === 0) {
      await wait(TRANSIENT_GET_RETRY_DELAY_MS);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Could not load project checklist data.");
}

async function fetchProjectChecklistRunList(projectId: string, options: { signal?: AbortSignal } = {}): Promise<ProjectChecklistRunDetails[]> {
  const payload = await readGetJsonWithRetry(`/api/projects/${projectId}/checklist-runs`, options);

  if (!isApiSuccessResponse(payload, isProjectChecklistRunListResponse)) {
    throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load project checklist run status.");
  }

  return payload.data.runs;
}

async function fetchProjectDocumentReadiness(projectId: string, options: { signal?: AbortSignal } = {}): Promise<ProjectDocumentReadinessResponse> {
  const payload = await readGetJsonWithRetry(`/api/projects/${projectId}/documents`, options);

  if (!isApiSuccessResponse(payload, isProjectDocumentReadinessResponse)) {
    throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load project document readiness.");
  }

  return payload.data;
}

function hasMeaningfulRunRefresh(
  currentRuns: ProjectChecklistRunDetails[],
  refreshedRuns: ProjectChecklistRunDetails[]
): boolean {
  const refreshedLatestRun = refreshedRuns[0];
  if (!refreshedLatestRun) {
    return false;
  }

  const currentRun = currentRuns.find((run) => run.id === refreshedLatestRun.id);
  return (
    !currentRun ||
    currentRun.runState !== refreshedLatestRun.runState ||
    currentRun.status !== refreshedLatestRun.status ||
    currentRun.completedDocuments !== refreshedLatestRun.completedDocuments ||
    currentRun.failedDocuments !== refreshedLatestRun.failedDocuments ||
    currentRun.completedQuestions !== refreshedLatestRun.completedQuestions ||
    currentRun.verifiedFindingCount !== refreshedLatestRun.verifiedFindingCount ||
    currentRun.missingEvidenceCount !== refreshedLatestRun.missingEvidenceCount ||
    currentRun.updatedAt !== refreshedLatestRun.updatedAt
  );
}

export function ProjectChecklistRunPanel({
  documentCount,
  initialRuns,
  notReadyDocumentCount = 0,
  projectId,
  refreshOnMount = true,
  showOperationalTelemetry = false,
  sourcesPanel
}: ProjectChecklistRunPanelProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<ProjectToolsTab>("checklist");
  const [runs, setRuns] = useState(initialRuns);
  const [readinessOverride, setReadinessOverride] = useState<{
    projectId: string;
    notReadyDocumentCount: number;
    documents: ProjectDocumentReadinessItem[];
    totalCount: number;
  } | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timingByRunId, setTimingByRunId] = useState<Record<string, ProjectChecklistRunTimingResponse>>({});
  const [timingError, setTimingError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const refreshRequestVersionRef = useRef(0);
  const timingRequestVersionRef = useRef(0);
  const latestRun = runs[0] ?? null;
  const isRunning = latestRun?.runState === "pending" || latestRun?.runState === "processing";
  const pollResetKey = latestRun
    ? [
        latestRun.id,
        latestRun.runState,
        latestRun.status,
        latestRun.updatedAt,
        latestRun.completedDocuments,
        latestRun.failedDocuments,
        latestRun.completedQuestions
      ].join(":")
    : null;
  const canRetryStaleRun = isStalePendingRun(latestRun, nowMs);
  const hasDocuments = documentCount > 0;
  const currentNotReadyDocumentCount = readinessOverride?.projectId === projectId
    ? readinessOverride.notReadyDocumentCount
    : notReadyDocumentCount;
  const currentReadinessDocuments = readinessOverride?.projectId === projectId ? readinessOverride.documents : [];
  const hasUnreadyDocuments = currentNotReadyDocumentCount > 0;
  const canRunChecklist = hasDocuments && !hasUnreadyDocuments && !isStarting && (!isRunning || canRetryStaleRun);
  const latestProgress = latestRun && latestRun.totalQuestions > 0
    ? Math.min(100, Math.round((latestRun.completedQuestions / latestRun.totalQuestions) * 100))
    : 0;
  const buttonLabel = isStarting
    ? canRetryStaleRun ? "Retrying checklist" : "Starting checklist"
    : canRetryStaleRun
      ? "Retry checklist"
      : isRunning ? "Checklist running" : latestRun ? "Run checklist again" : "Run checklist for project";
  const buttonTitle = !hasDocuments
    ? "Add project documents before running a project checklist."
    : hasUnreadyDocuments
      ? `${currentNotReadyDocumentCount} project document${currentNotReadyDocumentCount === 1 ? " is" : "s are"} still extracting or indexing.`
    : isRunning && !canRetryStaleRun
      ? "A project checklist run is already in progress."
      : undefined;
  const sortedRuns = useMemo(() => runs.slice(0, 5), [runs]);
  const toolsTabs = useMemo<Array<{ id: ProjectToolsTab; label: string }>>(() => {
    const tabs: Array<{ id: ProjectToolsTab; label: string }> = [
      { id: "checklist", label: "Checklist" },
      { id: "history", label: "Run history" }
    ];

    if (sourcesPanel) {
      tabs.push({ id: "sources", label: "Sources" });
    }

    return tabs;
  }, [sourcesPanel]);
  const latestTiming = showOperationalTelemetry && latestRun ? timingByRunId[latestRun.id] ?? null : null;
  const timingSummary = useMemo(() => summarizeTiming(latestTiming), [latestTiming]);
  const latestActivePhaseLabel = projectActivePhaseLabel(latestTiming);
  const visibleDocuments = latestRun?.documents.slice(0, 7) ?? [];
  const visibleReadinessDocuments = currentReadinessDocuments
    .filter((document) => !isProjectDocumentChecklistReady(document))
    .slice(0, 7);
  const readinessProgress = visibleReadinessDocuments.length > 0
    ? Math.round(
        visibleReadinessDocuments.reduce(
          (sum, document) => sum + Math.min(100, Math.max(0, document.processingState.progress.percent)),
          0
        ) / visibleReadinessDocuments.length
      )
    : 0;
  const hiddenReadinessDocumentCount = Math.max(currentNotReadyDocumentCount - visibleReadinessDocuments.length, 0);
  const latestRunTimingId = showOperationalTelemetry && latestRun && latestRun.documents.length > 0 ? latestRun.id : null;
  const latestRunTimingUpdatedAt = latestRun && latestRun.documents.length > 0 ? latestRun.updatedAt : null;

  const refreshProjectChecklistRuns = useCallback(async (options: { signal?: AbortSignal } = {}): Promise<void> => {
    const requestVersion = refreshRequestVersionRef.current + 1;
    refreshRequestVersionRef.current = requestVersion;
    setNowMs(Date.now());
    setIsRefreshing(true);

    try {
      const refreshedRuns = await fetchProjectChecklistRunList(projectId, options);

      if (refreshRequestVersionRef.current !== requestVersion) {
        return;
      }

      setRuns(refreshedRuns);
      setError(null);
    } catch (refreshError: unknown) {
      if (isAbortError(refreshError)) {
        throw refreshError;
      }

      if (refreshRequestVersionRef.current === requestVersion) {
        setError(refreshError instanceof Error ? refreshError.message : "Could not load project checklist run status.");
      }
    } finally {
      if (refreshRequestVersionRef.current === requestVersion) {
        setIsRefreshing(false);
      }
    }
  }, [projectId]);

  useEffect(() => {
    if (!hasDocuments || !refreshOnMount) {
      return undefined;
    }

    const refreshTimer = window.setTimeout(() => {
      void refreshProjectChecklistRuns();
    }, 0);

    return () => {
      window.clearTimeout(refreshTimer);
    };
  }, [hasDocuments, refreshOnMount, refreshProjectChecklistRuns]);

  const refreshProjectDocumentReadiness = useCallback(async (options: { signal?: AbortSignal } = {}): Promise<void> => {
    const refreshedReadiness = await fetchProjectDocumentReadiness(projectId, options);
    setReadinessOverride({
      projectId,
      notReadyDocumentCount: countUnreadyProjectDocuments(refreshedReadiness),
      documents: refreshedReadiness.documents,
      totalCount: refreshedReadiness.totalCount
    });
  }, [projectId]);

  useEffect(() => {
    if (!hasDocuments || currentNotReadyDocumentCount === 0) {
      return undefined;
    }

    const refreshTimer = window.setTimeout(() => {
      void refreshProjectDocumentReadiness();
    }, 0);

    return () => {
      window.clearTimeout(refreshTimer);
    };
  }, [currentNotReadyDocumentCount, hasDocuments, refreshProjectDocumentReadiness]);

  useAdaptivePolling({
    enabled: hasDocuments && currentNotReadyDocumentCount > 0,
    baseIntervalMs: POLL_BASE_INTERVAL_MS,
    maxIntervalMs: POLL_MAX_INTERVAL_MS,
    resetKey: `${projectId}:${currentNotReadyDocumentCount}`,
    poll: refreshProjectDocumentReadiness,
    onError: (refreshError: unknown) => {
      setError(refreshError instanceof Error ? refreshError.message : "Could not load project document readiness.");
    }
  });

  useAdaptivePolling({
    enabled: isRunning,
    baseIntervalMs: RUN_POLL_BASE_INTERVAL_MS,
    maxIntervalMs: RUN_POLL_MAX_INTERVAL_MS,
    resetKey: pollResetKey,
    poll: async ({ signal }) => {
      await refreshProjectChecklistRuns({ signal });
    },
    onError: (refreshError: unknown) => {
      setError(refreshError instanceof Error ? refreshError.message : "Could not load project checklist run status.");
    }
  });

  const refreshLatestRunTiming = useCallback(async (runId: string, options: { signal?: AbortSignal } = {}): Promise<void> => {
    const requestVersion = timingRequestVersionRef.current + 1;
    timingRequestVersionRef.current = requestVersion;

    try {
      const payload = await readGetJsonWithRetry(`/api/projects/${projectId}/checklist-runs/${runId}/timing`, options);

      if (timingRequestVersionRef.current !== requestVersion) {
        return;
      }

      if (!isApiSuccessResponse(payload, isProjectChecklistRunTimingResponse)) {
        throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load project checklist timing.");
      }

      setTimingByRunId((current) => ({
        ...current,
        [runId]: payload.data
      }));
      setTimingError(null);
    } catch (refreshError) {
      if (timingRequestVersionRef.current === requestVersion) {
        setTimingError(refreshError instanceof Error ? refreshError.message : "Could not load project checklist timing.");
      }
    }
  }, [projectId]);

  useEffect(() => {
    if (!latestRunTimingId) {
      return undefined;
    }

    const refreshTimer = window.setTimeout(() => {
      void refreshLatestRunTiming(latestRunTimingId);
    }, 0);

    return () => {
      window.clearTimeout(refreshTimer);
      timingRequestVersionRef.current += 1;
    };
  }, [latestRunTimingId, latestRunTimingUpdatedAt, refreshLatestRunTiming]);

  useAdaptivePolling({
    enabled: showOperationalTelemetry && isRunning && latestRunTimingId !== null,
    baseIntervalMs: RUN_POLL_BASE_INTERVAL_MS,
    maxIntervalMs: RUN_POLL_MAX_INTERVAL_MS,
    resetKey: latestRunTimingId ? `${latestRunTimingId}:${latestRunTimingUpdatedAt ?? ""}` : null,
    poll: async ({ signal }) => {
      if (latestRunTimingId) {
        await refreshLatestRunTiming(latestRunTimingId, { signal });
      }
    },
    onError: (refreshError: unknown) => {
      setTimingError(refreshError instanceof Error ? refreshError.message : "Could not load project checklist timing.");
    }
  });

  async function startProjectChecklistRun(): Promise<void> {
    if (!canRunChecklist) {
      return;
    }

    refreshRequestVersionRef.current += 1;
    setIsRefreshing(false);
    setIsStarting(true);
    setError(null);

    try {
      const response = await fetch(`/api/projects/${projectId}/checklist-runs`, {
        body: JSON.stringify({}),
        headers: {
          "Content-Type": "application/json"
        },
        method: "POST"
      });
      const payload = await readJson(response);

      if (!isApiSuccessResponse(payload, isRunProjectChecklistResponse)) {
        throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not start project checklist run.");
      }

      setRuns((currentRuns) => mergeRun(currentRuns, payload.data.run));
    } catch (startError) {
      const message = startError instanceof Error ? startError.message : "Could not start project checklist run.";
      try {
        const refreshedRuns = await fetchProjectChecklistRunList(projectId);
        const reconciledRun = hasMeaningfulRunRefresh(runs, refreshedRuns);
        setRuns(refreshedRuns);
        setError(reconciledRun ? null : message);
      } catch {
        setError(message);
      }
    } finally {
      setIsStarting(false);
    }
  }

  return (
    <section aria-label="Project tools">
      <div className="mb-2 px-1">
        <div
          className={[
            "grid gap-1 rounded-[9px] bg-[#f6f5f2] p-1 text-[12px] font-medium text-[#696762]",
            sourcesPanel ? "grid-cols-3" : "grid-cols-2"
          ].join(" ")}
          role="tablist"
          aria-label="Project tool tabs"
        >
          {toolsTabs.map((tab) => {
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                id={`project-tools-tab-${tab.id}`}
                role="tab"
                aria-controls={`project-tools-panel-${tab.id}`}
                aria-selected={isActive}
                onClick={() => {
                  setActiveTab(tab.id);
                }}
                className={[
                  "inline-flex h-8 min-w-0 items-center justify-center rounded-[7px] border px-2 transition focus:outline-none focus-visible:ring-1 focus-visible:ring-[#9b9891] focus-visible:ring-offset-1 focus-visible:ring-offset-[#f6f5f2]",
                  isActive
                    ? "border-[#d8d7d4] bg-white text-[#20201f] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                    : "border-transparent text-[#696762] hover:bg-white/70 hover:text-[#20201f]"
                ].join(" ")}
              >
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-hidden rounded-[14px] border border-[#d8d7d4] bg-white text-[#20201f]">
      {activeTab === "checklist" ? (
        <div
          id="project-tools-panel-checklist"
          role="tabpanel"
          aria-labelledby="project-tools-tab-checklist"
          className="px-6 py-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="project-checklist-title" className="text-[15px] font-medium leading-5 text-[#20201f]">
                Project checklist
              </h2>
              <p className="mt-1 text-[13px] leading-[18px] text-[#6f6f6b]">
                Run cited checklist review across project member documents.
              </p>
            </div>
            {latestRun ? (
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium leading-none ${statusClasses(latestRun.runState)}`}>
                {statusIcon(latestRun.runState)}
                {statusLabel(latestRun.runState)}
              </span>
            ) : null}
          </div>

      <button
        type="button"
        onClick={() => {
          void startProjectChecklistRun();
        }}
        disabled={!canRunChecklist}
        title={buttonTitle}
        className="mt-4 inline-flex h-8 w-full items-center justify-center gap-2 rounded-lg border border-[#d9d8d4] bg-[#111] px-3 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition hover:bg-[#2c2c2a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] disabled:cursor-not-allowed disabled:border-[#e1e0dd] disabled:bg-[#f1f0ed] disabled:text-[#88847e] disabled:shadow-none"
      >
        {isStarting || isRunning ? <RotateCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
        {buttonLabel}
      </button>

      {!hasDocuments ? (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] leading-[17px] text-amber-800">
          Add at least one project file before running a project checklist.
        </p>
      ) : null}

      {hasDocuments && hasUnreadyDocuments ? (
        <div className="mt-4 rounded-lg border border-[#eceae6] bg-[#faf9f7] p-3" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-[12px]">
            <p className="font-medium text-[#343431]">Preparing documents</p>
            <span className="shrink-0 text-[#8a8882]">Processing</span>
          </div>
          <div
            aria-label="Document preparation progress"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={readinessProgress}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#e8e5df]"
            role="progressbar"
          >
            <div className="h-full rounded-full bg-[#111]" style={{ width: `${readinessProgress}%` }} />
          </div>
          <p className="mt-2 text-[12px] leading-[17px] text-[#686762]">
            Waiting for extraction, chunking, and indexing.
          </p>
          {visibleReadinessDocuments.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {visibleReadinessDocuments.map((document) => (
                <li key={document.id} className="flex items-center justify-between gap-3 rounded-md border border-[#eceae6] bg-white px-2 py-1.5">
                  <span className="min-w-0 truncate text-[12px] font-medium text-[#3d3c38]">
                    {document.displayName || document.fileName}
                  </span>
                  <span className="shrink-0 text-[11px] text-[#77736d]">
                    {formatReadinessStageLabel(document)} - {formatReadinessDetail(document)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded-md border border-[#eceae6] bg-white px-2 py-1.5 text-[12px] text-[#77736d]">
              Loading document status...
            </p>
          )}
          {hiddenReadinessDocumentCount > 0 ? (
            <p className="mt-2 text-[11px] leading-[16px] text-[#77736d]">
              {hiddenReadinessDocumentCount} more document{hiddenReadinessDocumentCount === 1 ? "" : "s"} still processing.
            </p>
          ) : null}
        </div>
      ) : null}

      {latestRun ? (
        <div className="mt-4 rounded-lg border border-[#eceae6] bg-[#faf9f7] p-3">
          <div className="flex items-center justify-between gap-3 text-[12px]">
            <p className="font-medium text-[#343431]">{formatRunTitle(latestRun)}</p>
            {isRefreshing ? <span className="text-[#8a8882]">Refreshing</span> : null}
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#e8e5df]">
            <div className="h-full rounded-full bg-[#111]" style={{ width: `${latestProgress}%` }} />
          </div>
          <p className="mt-2 text-[12px] leading-[17px] text-[#686762]">{formatRunSummary(latestRun)}</p>
          {isRunning && latestActivePhaseLabel ? (
            <p className="mt-1 text-[11px] leading-[16px] text-[#77736d]">
              Current phase: {latestActivePhaseLabel}
            </p>
          ) : null}
          {visibleDocuments.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {visibleDocuments.map((document, index) => (
                <li key={document.id} className="flex items-center justify-between gap-3 rounded-md border border-[#eceae6] bg-white px-2 py-1.5">
                  <span className="min-w-0 truncate text-[12px] font-medium text-[#3d3c38]">
                    {documentDisplayName(document, index)}
                  </span>
                  <span className={document.status === "FAILED" ? "shrink-0 text-[11px] text-red-700" : document.status === "STARTING_CHECKLIST" ? "shrink-0 text-[11px] text-sky-700" : "shrink-0 text-[11px] text-[#77736d]"}>
                    {documentStatusLabel(document, latestTiming)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {latestTiming ? (
            <div className="mt-3 rounded-md border border-[#e5e1da] bg-white px-2 py-1.5 text-[11px] leading-[16px] text-[#686762]">
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <span>
                  Model capacity: {timingSummary.capacityWaitMs > 0 ? formatDuration(timingSummary.capacityWaitMs) : "no wait recorded"}
                </span>
                <span>Model latency: {formatDuration(timingSummary.modelLatencyMs)}</span>
                <span>Retries: {timingSummary.retryCount}</span>
                <span>Input: {formatTokenCount(timingSummary.inputTokens)}</span>
                <span>Output: {formatTokenCount(timingSummary.outputTokens)}</span>
                <span>Cache: {formatTokenCount(timingSummary.cacheTokens)}</span>
                <span>Est. cost: {formatCostUsd(timingSummary.estimatedCostUsd)}</span>
              </div>
            </div>
          ) : null}
          {timingError ? <p className="mt-2 text-[11px] leading-[16px] text-amber-700">{timingError}</p> : null}
        </div>
      ) : (
        <p className="mt-4 rounded-lg border border-[#eceae6] bg-[#faf9f7] px-3 py-2 text-[12px] leading-[17px] text-[#686762]">
          No project checklist run yet.
        </p>
      )}

          {error ? <p className="mt-3 text-[12px] leading-[17px] text-red-700">{error}</p> : null}
        </div>
      ) : null}

      {activeTab === "history" ? (
        <div
          id="project-tools-panel-history"
          role="tabpanel"
          aria-labelledby="project-tools-tab-history"
          className="px-6 py-5"
        >
          <h2 className="text-[15px] font-medium leading-5 text-[#20201f]">Run history</h2>
          {sortedRuns.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {sortedRuns.map((run) => (
                <li key={run.id} className="rounded-lg border border-[#eceae6] bg-white px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-[13px] font-medium text-[#343431]">{formatRunTitle(run)}</span>
                    <span className="shrink-0 text-[11px] text-[#8a8882]">{formatDateTime(run.createdAt)}</span>
                  </div>
                  <p className="mt-1 truncate text-[12px] text-[#77736d]">{run.templateName}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 rounded-lg border border-[#eceae6] bg-[#faf9f7] px-3 py-2 text-[12px] leading-[17px] text-[#686762]">
              No project checklist runs yet.
            </p>
          )}
        </div>
      ) : null}

      {activeTab === "sources" && sourcesPanel ? (
        <div
          id="project-tools-panel-sources"
          role="tabpanel"
          aria-labelledby="project-tools-tab-sources"
        >
          {sourcesPanel}
        </div>
      ) : null}
      </div>
    </section>
  );
}
