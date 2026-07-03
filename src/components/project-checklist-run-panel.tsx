"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Play, RotateCw } from "lucide-react";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import type {
  ProjectChecklistRunDetails,
  ProjectChecklistRunDocumentDetails,
  ProjectChecklistRunListResponse,
  ProjectRunState,
  RunProjectChecklistResponse
} from "@/types/api";

type ProjectChecklistRunPanelProps = {
  documentCount: number;
  initialRuns: ProjectChecklistRunDetails[];
  projectId: string;
  refreshOnMount?: boolean;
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
const POLL_INTERVAL_MS = 2_500;
const STALE_PENDING_RUN_RETRY_MS = 60_000;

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

function isRunProjectChecklistResponse(value: unknown): value is RunProjectChecklistResponse {
  return (
    isObject(value) &&
    typeof value.projectId === "string" &&
    typeof value.queued === "boolean" &&
    typeof value.reused === "boolean" &&
    isProjectChecklistRunDetails(value.run)
  );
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

export function ProjectChecklistRunPanel({
  documentCount,
  initialRuns,
  projectId,
  refreshOnMount = true
}: ProjectChecklistRunPanelProps): JSX.Element {
  const [runs, setRuns] = useState(initialRuns);
  const [isStarting, setIsStarting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const refreshRequestVersionRef = useRef(0);
  const latestRun = runs[0] ?? null;
  const isRunning = latestRun?.runState === "pending" || latestRun?.runState === "processing";
  const canRetryStaleRun = isStalePendingRun(latestRun, nowMs);
  const hasDocuments = documentCount > 0;
  const canRunChecklist = hasDocuments && !isStarting && (!isRunning || canRetryStaleRun);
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
    : isRunning && !canRetryStaleRun
      ? "A project checklist run is already in progress."
      : undefined;
  const sortedRuns = useMemo(() => runs.slice(0, 5), [runs]);

  const refreshProjectChecklistRuns = useCallback(async (): Promise<void> => {
    const requestVersion = refreshRequestVersionRef.current + 1;
    refreshRequestVersionRef.current = requestVersion;
    setNowMs(Date.now());
    setIsRefreshing(true);

    try {
      const payload = await fetch(`/api/projects/${projectId}/checklist-runs`, {
        cache: "no-store",
        method: "GET"
      }).then(readJson);

      if (refreshRequestVersionRef.current !== requestVersion) {
        return;
      }

      if (!isApiSuccessResponse(payload, isProjectChecklistRunListResponse)) {
        throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load project checklist run status.");
      }

      setRuns(payload.data.runs);
      setError(null);
    } catch (refreshError: unknown) {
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

  useEffect(() => {
    if (!isRunning) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      void refreshProjectChecklistRuns();
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [isRunning, refreshProjectChecklistRuns]);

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
      setError(startError instanceof Error ? startError.message : "Could not start project checklist run.");
    } finally {
      setIsStarting(false);
    }
  }

  return (
    <section aria-labelledby="project-checklist-title" className="border-b border-[#e4e2de] px-6 py-5">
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
        </div>
      ) : (
        <p className="mt-4 rounded-lg border border-[#eceae6] bg-[#faf9f7] px-3 py-2 text-[12px] leading-[17px] text-[#686762]">
          No project checklist run yet.
        </p>
      )}

      {error ? <p className="mt-3 text-[12px] leading-[17px] text-red-700">{error}</p> : null}

      {sortedRuns.length > 0 ? (
        <div className="mt-5">
          <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#8a8882]">Run history</h3>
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
        </div>
      ) : null}
    </section>
  );
}
