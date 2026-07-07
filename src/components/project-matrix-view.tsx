"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Clock3, FileText, ShieldCheck, ShieldQuestion, TriangleAlert, X } from "lucide-react";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { getCachedProjectMatrixData, loadProjectMatrixData, rememberProjectMatrixData } from "@/lib/client/project-matrix-cache";
import type {
  ProjectMatrixCellDetails,
  ProjectMatrixCellEvidenceResponse,
  ProjectMatrixCellTraceResponse,
  ProjectMatrixData,
  ProjectMatrixQuestion,
  ProjectMatrixResponse,
  WorkflowTraceEventDetails
} from "@/types/api";

type MatrixStatus = "approved" | "at-risk" | "needs-review";
type FindingStatus = "found" | "at-risk" | "needs-review" | "not-found" | "failed";
type MatrixFilter = "all" | MatrixStatus;
type MatrixReviewerFilter = "all" | ProjectMatrixCellDetails["reviewerStatus"];
type ReviewDecision = "approved" | "needs-review" | "rejected";
type TraceLoadState =
  | {
      status: "idle" | "loading";
      events: WorkflowTraceEventDetails[];
      error: null;
    }
  | {
      status: "loaded";
      events: WorkflowTraceEventDetails[];
      error: null;
    }
  | {
      status: "error";
      events: WorkflowTraceEventDetails[];
      error: string;
    };
type EvidenceLoadState =
  | {
      status: "idle" | "loading";
      evidence: ProjectMatrixEvidence[];
      evidenceCount: number;
      verifiedEvidenceCount: number;
      error: null;
    }
  | {
      status: "loaded";
      evidence: ProjectMatrixEvidence[];
      evidenceCount: number;
      verifiedEvidenceCount: number;
      error: null;
    }
  | {
      status: "error";
      evidence: ProjectMatrixEvidence[];
      evidenceCount: number;
      verifiedEvidenceCount: number;
      error: string;
    };
type ProjectMatrixEvidence = ProjectMatrixCellDetails["evidence"][number];

type ProjectMatrixRow = {
  id: number;
  projectRunDocumentId: string | null;
  projectDocumentId: string | null;
  documentId: string;
  document: string;
  type: string;
  entity: string;
  cells: ProjectMatrixCellDetails[];
  status: MatrixStatus;
  reviewSummary: string;
  updatedAt: string | null;
  runState: ProjectMatrixData["rows"][number]["runState"];
  failureReason: string | null;
  missingCellCount: number;
};

type SelectedCell = {
  rowId: number;
  cellId: string;
};

type ProjectMatrixViewProps = {
  projectId: string;
  projectName: string;
  initialMatrixData: ProjectMatrixData;
  refreshOnMount?: boolean;
};

type ProjectMatrixDeferredViewProps = {
  projectId: string;
  projectName: string;
};
type ProjectMatrixDeferredState = {
  matrixData: ProjectMatrixData;
  projectId: string;
};
type ProjectMatrixDeferredErrorState = {
  message: string;
  projectId: string;
};

type ProjectMatrixCellReviewApiResponse = {
  data?: {
    cell?: ProjectMatrixCellDetails;
  };
  error?: string;
};

type ProjectMatrixCellTraceApiResponse = {
  data?: ProjectMatrixCellTraceResponse;
  error?: string;
};

type ProjectMatrixCellEvidenceApiResponse = {
  data?: ProjectMatrixCellEvidenceResponse;
  error?: string;
};

const MATRIX_FILTERS: Array<{
  label: string;
  value: MatrixFilter;
}> = [
  { label: "All", value: "all" },
  { label: "Approved", value: "approved" },
  { label: "At risk", value: "at-risk" },
  { label: "Needs review", value: "needs-review" }
];

const MATRIX_REVIEWER_FILTERS: Array<{
  label: string;
  value: MatrixReviewerFilter;
}> = [
  { label: "All reviewers", value: "all" },
  { label: "Pending review", value: "PENDING" },
  { label: "Approved", value: "APPROVED" },
  { label: "Needs review", value: "NEEDS_REVIEW" },
  { label: "Rejected", value: "REJECTED" }
];

const PROJECT_RUN_STATES = new Set<ProjectMatrixData["runState"]>(["pending", "processing", "complete", "failed", "partial"]);
const CHECKLIST_RUN_STATUSES = new Set<ProjectMatrixData["rows"][number]["status"]>([
  "QUEUED",
  "STARTING_CHECKLIST",
  "RUNNING_CHECKLIST",
  "CHECKLIST_COMPLETED",
  "MATRIX_PERSISTING",
  "COMPLETED",
  "FAILED"
]);
const CHECKLIST_FINDING_STATUSES = new Set<ProjectMatrixCellDetails["status"]>(["FOUND", "AT_RISK", "NEEDS_REVIEW", "NOT_FOUND"]);
const CHECKLIST_FINDING_EXECUTION_STATUSES = new Set<ProjectMatrixCellDetails["executionStatus"]>(["COMPLETED", "FAILED"]);
const CHECKLIST_RISK_LEVELS = new Set<ProjectMatrixCellDetails["riskLevel"]>(["NONE", "LOW", "MEDIUM", "HIGH", "UNKNOWN"]);
const CHECKLIST_REVIEWER_STATUSES = new Set<ProjectMatrixCellDetails["reviewerStatus"]>(["PENDING", "APPROVED", "REJECTED", "NEEDS_REVIEW"]);
const DOCUMENT_TYPES = new Set<ProjectMatrixData["rows"][number]["documentType"]>(["CONTRACT", "INVOICE", "REPORT", "FINANCIAL_STATEMENT", "UNKNOWN"]);
const MATRIX_REFRESH_INTERVAL_MS = 2_500;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringOrNull(value: unknown): value is string | null {
  return typeof value === "string" || value === null;
}

function isNumberOrNull(value: unknown): value is number | null {
  return typeof value === "number" || value === null;
}

function isProjectRunState(value: unknown): value is ProjectMatrixData["runState"] {
  return typeof value === "string" && PROJECT_RUN_STATES.has(value as ProjectMatrixData["runState"]);
}

function isChecklistRunStatusOrNull(value: unknown): value is ProjectMatrixData["rows"][number]["status"] {
  return value === null || (typeof value === "string" && CHECKLIST_RUN_STATUSES.has(value as ProjectMatrixData["rows"][number]["status"]));
}

function isChecklistFindingStatus(value: unknown): value is ProjectMatrixCellDetails["status"] {
  return typeof value === "string" && CHECKLIST_FINDING_STATUSES.has(value as ProjectMatrixCellDetails["status"]);
}

function isChecklistFindingExecutionStatus(value: unknown): value is ProjectMatrixCellDetails["executionStatus"] {
  return typeof value === "string" && CHECKLIST_FINDING_EXECUTION_STATUSES.has(value as ProjectMatrixCellDetails["executionStatus"]);
}

function isChecklistRiskLevel(value: unknown): value is ProjectMatrixCellDetails["riskLevel"] {
  return typeof value === "string" && CHECKLIST_RISK_LEVELS.has(value as ProjectMatrixCellDetails["riskLevel"]);
}

function isChecklistReviewerStatus(value: unknown): value is ProjectMatrixCellDetails["reviewerStatus"] {
  return typeof value === "string" && CHECKLIST_REVIEWER_STATUSES.has(value as ProjectMatrixCellDetails["reviewerStatus"]);
}

function isDocumentType(value: unknown): value is ProjectMatrixData["rows"][number]["documentType"] {
  return typeof value === "string" && DOCUMENT_TYPES.has(value as ProjectMatrixData["rows"][number]["documentType"]);
}

function isProjectMatrixQuestion(value: unknown): value is ProjectMatrixQuestion {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.key === "string" &&
    typeof value.label === "string" &&
    typeof value.prompt === "string" &&
    typeof value.position === "number"
  );
}

function isProjectMatrixEvidence(value: unknown): value is ProjectMatrixEvidence {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.cellId === "string" &&
    typeof value.projectRunId === "string" &&
    typeof value.projectRunDocumentId === "string" &&
    typeof value.projectId === "string" &&
    typeof value.projectDocumentId === "string" &&
    typeof value.documentId === "string" &&
    typeof value.chunkId === "string" &&
    typeof value.citationIndex === "number" &&
    typeof value.quotedText === "string" &&
    isNumberOrNull(value.pageNumber) &&
    isStringOrNull(value.section) &&
    typeof value.chunkPosition === "number" &&
    typeof value.chunkContentHash === "string" &&
    isNumberOrNull(value.relevanceScore) &&
    typeof value.verified === "boolean" &&
    typeof value.createdAt === "string"
  );
}

function isProjectMatrixCellDetails(value: unknown): value is ProjectMatrixCellDetails {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.projectRunId === "string" &&
    typeof value.projectRunDocumentId === "string" &&
    typeof value.projectId === "string" &&
    typeof value.projectDocumentId === "string" &&
    typeof value.documentId === "string" &&
    typeof value.sourceFindingId === "string" &&
    typeof value.questionId === "string" &&
    typeof value.questionKey === "string" &&
    typeof value.questionLabel === "string" &&
    typeof value.questionPrompt === "string" &&
    typeof value.questionPosition === "number" &&
    isChecklistFindingStatus(value.status) &&
    isChecklistFindingExecutionStatus(value.executionStatus) &&
    isChecklistRiskLevel(value.riskLevel) &&
    typeof value.answer === "string" &&
    isStringOrNull(value.rationale) &&
    isNumberOrNull(value.confidence) &&
    typeof value.citationQuoteVerified === "boolean" &&
    typeof value.evidenceMissing === "boolean" &&
    Array.isArray(value.qualityIssues) &&
    value.qualityIssues.every((issue) => typeof issue === "string") &&
    isChecklistReviewerStatus(value.reviewerStatus) &&
    isStringOrNull(value.reviewerNote) &&
    isStringOrNull(value.reviewedBy) &&
    isStringOrNull(value.reviewedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    typeof value.evidenceCount === "number" &&
    typeof value.verifiedEvidenceCount === "number" &&
    Array.isArray(value.evidence) &&
    value.evidence.every(isProjectMatrixEvidence)
  );
}

function isProjectMatrixDocumentRow(value: unknown): value is ProjectMatrixData["rows"][number] {
  return (
    isObject(value) &&
    isStringOrNull(value.projectRunDocumentId) &&
    isStringOrNull(value.projectDocumentId) &&
    typeof value.documentId === "string" &&
    typeof value.documentFileName === "string" &&
    typeof value.documentDisplayName === "string" &&
    isDocumentType(value.documentType) &&
    isStringOrNull(value.documentRunId) &&
    isChecklistRunStatusOrNull(value.status) &&
    isProjectRunState(value.runState) &&
    isStringOrNull(value.failureReason) &&
    typeof value.plannedCellCount === "number" &&
    typeof value.generatedCellCount === "number" &&
    typeof value.missingCellCount === "number" &&
    Array.isArray(value.cells) &&
    value.cells.every(isProjectMatrixCellDetails)
  );
}

function isProjectMatrixData(value: unknown): value is ProjectMatrixData {
  return (
    isObject(value) &&
    typeof value.projectId === "string" &&
    (value.run === null || isObject(value.run)) &&
    isProjectRunState(value.runState) &&
    Array.isArray(value.questions) &&
    value.questions.every(isProjectMatrixQuestion) &&
    Array.isArray(value.rows) &&
    value.rows.every(isProjectMatrixDocumentRow) &&
    typeof value.plannedCellCount === "number" &&
    typeof value.generatedCellCount === "number" &&
    typeof value.missingCellCount === "number"
  );
}

function isProjectMatrixResponse(value: unknown): value is ProjectMatrixResponse {
  return isObject(value) && typeof value.projectId === "string" && isProjectMatrixData(value.matrix);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error("Project matrix response was not valid JSON.");
  }
}

function filterCount(rows: ProjectMatrixRow[], filter: MatrixFilter): number {
  if (filter === "all") {
    return rows.length;
  }

  return rows.filter((row) => row.status === filter).length;
}

function rowMatchesReviewerFilter(row: ProjectMatrixRow, reviewerFilter: MatrixReviewerFilter): boolean {
  return reviewerFilter === "all" || row.cells.some((cell) => cell.reviewerStatus === reviewerFilter);
}

function rowMatchesFilters(
  row: ProjectMatrixRow,
  filters: {
    status: MatrixFilter;
    documentId: string;
    reviewer: MatrixReviewerFilter;
  }
): boolean {
  return (
    (filters.status === "all" || row.status === filters.status) &&
    (filters.documentId === "all" || row.documentId === filters.documentId) &&
    rowMatchesReviewerFilter(row, filters.reviewer)
  );
}

function formatDocumentType(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function toFindingStatus(cell: ProjectMatrixCellDetails): FindingStatus {
  if (cell.executionStatus === "FAILED") {
    return "failed";
  }

  if (cell.status === "FOUND") {
    return "found";
  }

  if (cell.status === "AT_RISK") {
    return "at-risk";
  }

  if (cell.status === "NOT_FOUND") {
    return "not-found";
  }

  return "needs-review";
}

function reviewDecisionFromStatus(status: ProjectMatrixCellDetails["reviewerStatus"]): ReviewDecision | undefined {
  if (status === "APPROVED") {
    return "approved";
  }

  if (status === "NEEDS_REVIEW") {
    return "needs-review";
  }

  if (status === "REJECTED") {
    return "rejected";
  }

  return undefined;
}

function reviewerStatusFromDecision(decision: ReviewDecision): Exclude<ProjectMatrixCellDetails["reviewerStatus"], "PENDING"> {
  if (decision === "approved") {
    return "APPROVED";
  }

  if (decision === "needs-review") {
    return "NEEDS_REVIEW";
  }

  return "REJECTED";
}

function rowStatusFromCells(cells: ProjectMatrixCellDetails[], missingCellCount: number): MatrixStatus {
  if (cells.some((cell) => cell.status === "AT_RISK" || cell.reviewerStatus === "REJECTED")) {
    return "at-risk";
  }

  if (
    missingCellCount > 0 ||
    cells.length === 0 ||
    cells.some((cell) => cell.status === "NEEDS_REVIEW" || cell.executionStatus === "FAILED" || cell.reviewerStatus !== "APPROVED")
  ) {
    return "needs-review";
  }

  return "approved";
}

function buildReviewSummary(cells: ProjectMatrixCellDetails[], missingCellCount: number): string {
  const approvedCount = cells.filter((cell) => cell.reviewerStatus === "APPROVED").length;
  const rejectedCount = cells.filter((cell) => cell.reviewerStatus === "REJECTED").length;
  const needsReviewCount = cells.filter((cell) => cell.reviewerStatus === "NEEDS_REVIEW").length;
  const pendingCount = cells.filter((cell) => cell.reviewerStatus === "PENDING").length;
  const openCount = rejectedCount + needsReviewCount + pendingCount + missingCellCount;

  if (cells.length === 0) {
    return missingCellCount > 0 ? `${missingCellCount} cells pending` : "No saved cells";
  }

  if (openCount === 0) {
    return `${approvedCount} of ${cells.length} cells approved`;
  }

  return `${approvedCount} approved, ${openCount} need review`;
}

function latestCellTimestamp(cells: ProjectMatrixCellDetails[]): string | null {
  const timestamps = cells
    .map((cell) => cell.reviewedAt ?? cell.updatedAt)
    .map((value) => {
      const timestamp = new Date(value).getTime();
      return Number.isFinite(timestamp) ? timestamp : null;
    })
    .filter((value): value is number => value !== null);

  if (timestamps.length === 0) {
    return null;
  }

  return new Date(Math.max(...timestamps)).toISOString();
}

function toProjectMatrixRows(matrix: ProjectMatrixData): ProjectMatrixRow[] {
  return matrix.rows.map((row, index) => ({
    id: index + 1,
    projectRunDocumentId: row.projectRunDocumentId,
    projectDocumentId: row.projectDocumentId,
    documentId: row.documentId,
    document: row.documentDisplayName,
    type: formatDocumentType(row.documentType),
    entity: row.documentFileName,
    cells: row.cells,
    status: rowStatusFromCells(row.cells, row.missingCellCount),
    reviewSummary: buildReviewSummary(row.cells, row.missingCellCount),
    updatedAt: latestCellTimestamp(row.cells),
    runState: row.runState,
    failureReason: row.failureReason,
    missingCellCount: row.missingCellCount
  }));
}

function filterDotClass(filter: MatrixFilter): string {
  if (filter === "approved") {
    return "bg-[#34C48B]";
  }

  if (filter === "at-risk") {
    return "bg-[#EB5C61]";
  }

  if (filter === "needs-review") {
    return "bg-[#F0A93D]";
  }

  return "bg-[#8C8C96]";
}

function findingDotClass(status: FindingStatus): string {
  if (status === "found") {
    return "bg-[#34C48B]";
  }

  if (status === "at-risk") {
    return "bg-[#EB5C61]";
  }

  if (status === "needs-review") {
    return "bg-[#F0A93D]";
  }

  return "bg-[#8C8C96]";
}

function statusLabel(status: MatrixStatus | FindingStatus): string {
  if (status === "at-risk") {
    return "At risk";
  }

  if (status === "needs-review") {
    return "Needs review";
  }

  if (status === "failed") {
    return "Failed";
  }

  if (status === "not-found") {
    return "Not found";
  }

  if (status === "found") {
    return "Found";
  }

  return "Approved";
}

function statusPillClass(status: MatrixStatus | FindingStatus): string {
  if (status === "approved" || status === "found") {
    return "bg-[rgba(52,196,139,0.13)] text-[#249c6b]";
  }

  if (status === "at-risk" || status === "failed") {
    return "bg-[rgba(235,92,97,0.14)] text-[#c93f45]";
  }

  if (status === "needs-review") {
    return "bg-[rgba(240,169,61,0.14)] text-[#b97816]";
  }

  return "border border-[#e4e4e4] bg-white text-[#8a8a8a]";
}

function StatusIcon({ status }: { status: MatrixStatus | FindingStatus }): JSX.Element | null {
  if (status === "approved" || status === "found") {
    return <Check className="h-2.5 w-2.5" aria-hidden="true" />;
  }

  if (status === "at-risk" || status === "failed") {
    return <TriangleAlert className="h-2.5 w-2.5" aria-hidden="true" />;
  }

  if (status === "needs-review") {
    return <Clock3 className="h-2.5 w-2.5" aria-hidden="true" />;
  }

  return null;
}

function StatusPill({ status }: { status: MatrixStatus | FindingStatus }): JSX.Element {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ${statusPillClass(status)}`}>
      <StatusIcon status={status} />
      {statusLabel(status)}
    </span>
  );
}

function formatEvidenceLocation(evidence: ProjectMatrixEvidence): string {
  const parts = [
    evidence.section,
    evidence.pageNumber ? `page ${evidence.pageNumber}` : null,
    `chunk ${evidence.chunkPosition}`
  ].filter((part): part is string => Boolean(part));

  return parts.join(", ");
}

function formatEvidenceHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}...` : hash;
}

function formatRelativeTime(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) {
    return "recently";
  }

  const elapsedMs = Math.max(0, Date.now() - timestamp);
  const minuteMs = 60 * 1000;
  const hourMs = 60 * minuteMs;
  const dayMs = 24 * hourMs;

  if (elapsedMs < minuteMs) {
    return "just now";
  }

  if (elapsedMs < hourMs) {
    const minutes = Math.floor(elapsedMs / minuteMs);
    return `${minutes}m ago`;
  }

  if (elapsedMs < dayMs) {
    const hours = Math.floor(elapsedMs / hourMs);
    return `${hours}h ago`;
  }

  const days = Math.floor(elapsedMs / dayMs);
  return `${days}d ago`;
}

function reviewStatusLabel(status: ProjectMatrixCellDetails["reviewerStatus"]): string {
  if (status === "APPROVED") {
    return "Approved";
  }

  if (status === "REJECTED") {
    return "Rejected";
  }

  if (status === "NEEDS_REVIEW") {
    return "Needs review";
  }

  return "Pending review";
}

function reviewStatusPillClass(status: ProjectMatrixCellDetails["reviewerStatus"]): string {
  if (status === "APPROVED") {
    return "bg-[rgba(52,196,139,0.13)] text-[#249c6b]";
  }

  if (status === "REJECTED") {
    return "bg-[rgba(235,92,97,0.14)] text-[#c93f45]";
  }

  return "bg-[rgba(240,169,61,0.14)] text-[#b97816]";
}

function traceStatusPillClass(status: WorkflowTraceEventDetails["status"]): string {
  if (status === "COMPLETED") {
    return "bg-[rgba(52,196,139,0.13)] text-[#249c6b]";
  }

  if (status === "FAILED") {
    return "bg-[rgba(235,92,97,0.14)] text-[#c93f45]";
  }

  return "bg-[rgba(240,169,61,0.14)] text-[#b97816]";
}

function sourceDocumentHref(documentId: string): string {
  return `/dashboard/documents/${encodeURIComponent(documentId)}`;
}

function findCellForQuestion(row: ProjectMatrixRow, questionId: string): ProjectMatrixCellDetails | null {
  return row.cells.find((cell) => cell.questionId === questionId) ?? null;
}

function findSelected(
  rows: ProjectMatrixRow[],
  questions: ProjectMatrixQuestion[],
  selected: SelectedCell | null
): { row: ProjectMatrixRow; question: ProjectMatrixQuestion; cell: ProjectMatrixCellDetails } | null {
  if (!selected) {
    return null;
  }

  const row = rows.find((candidate) => candidate.id === selected.rowId);
  const cell = row?.cells.find((candidate) => candidate.id === selected.cellId);
  const question = cell ? questions.find((candidate) => candidate.id === cell.questionId) : null;
  return row && cell && question ? { row, question, cell } : null;
}

function missingCellSummary(row: ProjectMatrixRow): string {
  if (row.failureReason) {
    return row.failureReason;
  }

  if (row.runState === "processing") {
    return "Checklist processing is still running for this document.";
  }

  if (row.runState === "failed") {
    return "Checklist processing failed before this cell was generated.";
  }

  if (row.runState === "partial") {
    return "This checklist run completed with missing cells.";
  }

  return "Run a project checklist to generate this cell.";
}

function matrixTableMinWidth(questionCount: number): number {
  return 42 + 230 + 130 + Math.max(questionCount, 1) * 230 + 150;
}

function ProjectMatrixDeferredFallback({ projectName }: { projectName: string }): JSX.Element {
  return (
    <section className="mt-8 min-w-0 text-[#171717]" aria-label={`${projectName} matrix loading`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="h-5 w-32 animate-pulse rounded bg-[#eceae5]" />
          <div className="mt-2 h-4 w-56 animate-pulse rounded bg-[#eceae5]" />
        </div>
        <div className="h-8 w-36 animate-pulse rounded-lg bg-[#eceae5]" />
      </div>
      <div className="mt-5 overflow-hidden rounded-xl border border-[#e4e2dc]">
        {["one", "two", "three", "four"].map((row) => (
          <div key={row} className="grid grid-cols-[180px_repeat(3,minmax(140px,1fr))] gap-3 border-b border-[#efede8] px-4 py-3 last:border-b-0">
            <div className="h-4 w-32 animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#eceae5]" />
          </div>
        ))}
      </div>
    </section>
  );
}

export function ProjectMatrixDeferredView({ projectId, projectName }: ProjectMatrixDeferredViewProps): JSX.Element {
  const [matrixState, setMatrixState] = useState<ProjectMatrixDeferredState | null>(() => {
    const cachedMatrixData = getCachedProjectMatrixData(projectId);
    return cachedMatrixData ? { projectId, matrixData: cachedMatrixData } : null;
  });
  const [errorState, setErrorState] = useState<ProjectMatrixDeferredErrorState | null>(null);
  const matrixData = matrixState?.projectId === projectId ? matrixState.matrixData : null;
  const error = errorState?.projectId === projectId ? errorState.message : null;

  useEffect(() => {
    let cancelled = false;

    async function loadMatrix(): Promise<void> {
      try {
        const loadedMatrixData = await loadProjectMatrixData(projectId);

        if (cancelled) {
          return;
        }

        setMatrixState({ projectId, matrixData: loadedMatrixData });
        setErrorState(null);
      } catch (loadError) {
        if (!cancelled) {
          setErrorState({
            projectId,
            message: loadError instanceof Error ? loadError.message : "Could not load project matrix."
          });
        }
      }
    }

    void loadMatrix();

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  if (error) {
    return (
      <section className="mt-8 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
        {error}
      </section>
    );
  }

  if (!matrixData) {
    return <ProjectMatrixDeferredFallback projectName={projectName} />;
  }

  return <ProjectMatrixView projectId={projectId} projectName={projectName} initialMatrixData={matrixData} refreshOnMount={false} />;
}

export function ProjectMatrixView({
  projectId,
  projectName,
  initialMatrixData,
  refreshOnMount = true
}: ProjectMatrixViewProps): JSX.Element {
  const [matrixData, setMatrixData] = useState(initialMatrixData);
  const questions = matrixData.questions;
  const [rows, setRows] = useState<ProjectMatrixRow[]>(() => toProjectMatrixRows(initialMatrixData));
  const [activeFilter, setActiveFilter] = useState<MatrixFilter>("all");
  const [activeDocumentId, setActiveDocumentId] = useState("all");
  const [activeReviewerFilter, setActiveReviewerFilter] = useState<MatrixReviewerFilter>("all");
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  const [panelVisible, setPanelVisible] = useState(false);
  const [savingCellId, setSavingCellId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [isRefreshingMatrix, setIsRefreshingMatrix] = useState(false);
  const [evidenceByCellId, setEvidenceByCellId] = useState<Record<string, EvidenceLoadState>>({});
  const [traceByCellId, setTraceByCellId] = useState<Record<string, TraceLoadState>>({});
  const closeTimerRef = useRef<number | null>(null);
  const openFrameRef = useRef<number | null>(null);
  const evidenceByCellIdRef = useRef(evidenceByCellId);
  const traceByCellIdRef = useRef(traceByCellId);
  const mountedRef = useRef(true);
  const matrixRefreshRequestVersionRef = useRef(0);
  const selectedDetails = findSelected(rows, questions, selected);
  const selectedCell = selectedDetails?.cell ?? null;
  const selectedCellId = selectedCell?.id ?? null;
  const selectedTraceStatus = selectedCellId ? traceByCellId[selectedCellId]?.status ?? "idle" : "idle";
  const selectedReview = selectedDetails ? reviewDecisionFromStatus(selectedDetails.cell.reviewerStatus) : undefined;
  const isSavingSelected = Boolean(selectedDetails && savingCellId === selectedDetails.cell.id);
  const selectedEvidence: EvidenceLoadState | null = selectedDetails
    ? evidenceByCellId[selectedDetails.cell.id] ?? {
      status: "idle",
      evidence: selectedDetails.cell.evidence,
      evidenceCount: selectedDetails.cell.evidenceCount,
      verifiedEvidenceCount: selectedDetails.cell.verifiedEvidenceCount,
      error: null
    }
    : null;
  const selectedTrace = selectedDetails ? traceByCellId[selectedDetails.cell.id] ?? { status: "idle", events: [], error: null } : null;
  const documentOptions = useMemo(
    () => rows.map((row) => ({
      documentId: row.documentId,
      label: row.document
    })),
    [rows]
  );
  const filteredRows = useMemo(
    () => rows.filter((row) => rowMatchesFilters(row, {
      status: activeFilter,
      documentId: activeDocumentId,
      reviewer: activeReviewerFilter
    })),
    [activeDocumentId, activeFilter, activeReviewerFilter, rows]
  );
  const hasActiveRun = matrixData.run !== null && (matrixData.runState === "pending" || matrixData.runState === "processing");

  const refreshMatrix = useCallback(async (): Promise<void> => {
    const requestVersion = matrixRefreshRequestVersionRef.current + 1;
    matrixRefreshRequestVersionRef.current = requestVersion;
    setIsRefreshingMatrix(true);

    try {
      const payload = await fetch(`/api/projects/${encodeURIComponent(projectId)}/matrix`, {
        cache: "no-store",
        method: "GET"
      }).then(readJson);

      if (!mountedRef.current || matrixRefreshRequestVersionRef.current !== requestVersion) {
        return;
      }

      if (!isApiSuccessResponse(payload, isProjectMatrixResponse)) {
        throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load project matrix.");
      }

      rememberProjectMatrixData(projectId, payload.data.matrix);
      setMatrixData(payload.data.matrix);
      setRows(toProjectMatrixRows(payload.data.matrix));
      setMatrixError(null);
    } catch (error) {
      if (mountedRef.current && matrixRefreshRequestVersionRef.current === requestVersion) {
        setMatrixError(error instanceof Error ? error.message : "Could not load project matrix.");
      }
    } finally {
      if (mountedRef.current && matrixRefreshRequestVersionRef.current === requestVersion) {
        setIsRefreshingMatrix(false);
      }
    }
  }, [projectId]);

  useEffect(() => {
    evidenceByCellIdRef.current = evidenceByCellId;
  }, [evidenceByCellId]);

  useEffect(() => {
    traceByCellIdRef.current = traceByCellId;
  }, [traceByCellId]);

  useEffect(() => {
    rememberProjectMatrixData(projectId, initialMatrixData);
    setMatrixData(initialMatrixData);
    setRows(toProjectMatrixRows(initialMatrixData));
    setMatrixError(null);
  }, [initialMatrixData, projectId]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;

      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
      }

      if (openFrameRef.current) {
        window.cancelAnimationFrame(openFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!refreshOnMount) {
      return undefined;
    }

    const refreshTimer = window.setTimeout(() => {
      void refreshMatrix();
    }, 0);

    return () => {
      window.clearTimeout(refreshTimer);
    };
  }, [refreshMatrix, refreshOnMount]);

  useEffect(() => {
    if (!hasActiveRun) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      void refreshMatrix();
    }, MATRIX_REFRESH_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [hasActiveRun, refreshMatrix]);

  useEffect(() => {
    if (!selectedCellId) {
      return;
    }

    const cellId = selectedCellId;
    const currentTrace = traceByCellIdRef.current[cellId];
    if (currentTrace && currentTrace.status !== "idle") {
      return;
    }

    setTraceByCellId((current) => ({
      ...current,
      [cellId]: {
        status: "loading",
        events: current[cellId]?.events ?? [],
        error: null
      }
    }));

    async function loadTrace(): Promise<void> {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/matrix/cells/${encodeURIComponent(cellId)}/trace`);
        const body = await response.json() as ProjectMatrixCellTraceApiResponse;
        if (!response.ok || !body.data?.trace) {
          throw new Error(body.error ?? "Could not load workflow trace.");
        }

        if (mountedRef.current) {
          setTraceByCellId((current) => ({
            ...current,
            [cellId]: {
              status: "loaded",
              events: body.data?.trace ?? [],
              error: null
            }
          }));
        }
      } catch (error) {
        if (mountedRef.current) {
          setTraceByCellId((current) => ({
            ...current,
            [cellId]: {
              status: "error",
              events: current[cellId]?.events ?? [],
              error: error instanceof Error ? error.message : "Could not load workflow trace."
            }
          }));
        }
      }
    }

    void loadTrace();
  }, [projectId, selectedCellId, selectedTraceStatus]);

  useEffect(() => {
    if (!selectedCell || !selectedCellId) {
      return;
    }

    const cellId = selectedCellId;
    const fallbackEvidence = selectedCell.evidence;
    const fallbackEvidenceCount = selectedCell.evidenceCount;
    const fallbackVerifiedEvidenceCount = selectedCell.verifiedEvidenceCount;
    const currentEvidence = evidenceByCellIdRef.current[cellId];
    if (currentEvidence && currentEvidence.status !== "idle") {
      return;
    }

    setEvidenceByCellId((current) => ({
      ...current,
      [cellId]: {
        status: "loading",
        evidence: current[cellId]?.evidence ?? fallbackEvidence,
        evidenceCount: current[cellId]?.evidenceCount ?? fallbackEvidenceCount,
        verifiedEvidenceCount: current[cellId]?.verifiedEvidenceCount ?? fallbackVerifiedEvidenceCount,
        error: null
      }
    }));

    async function loadEvidence(): Promise<void> {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/matrix/cells/${encodeURIComponent(cellId)}/evidence`);
        const body = await response.json() as ProjectMatrixCellEvidenceApiResponse;
        if (!response.ok || !body.data?.evidence) {
          throw new Error(body.error ?? "Could not load complete evidence.");
        }

        if (mountedRef.current) {
          setEvidenceByCellId((current) => ({
            ...current,
            [cellId]: {
              status: "loaded",
              evidence: body.data?.evidence ?? [],
              evidenceCount: body.data?.evidenceCount ?? 0,
              verifiedEvidenceCount: body.data?.verifiedEvidenceCount ?? 0,
              error: null
            }
          }));
        }
      } catch (error) {
        if (mountedRef.current) {
          setEvidenceByCellId((current) => ({
            ...current,
            [cellId]: {
              status: "error",
              evidence: current[cellId]?.evidence ?? fallbackEvidence,
              evidenceCount: current[cellId]?.evidenceCount ?? fallbackEvidenceCount,
              verifiedEvidenceCount: current[cellId]?.verifiedEvidenceCount ?? fallbackVerifiedEvidenceCount,
              error: error instanceof Error ? error.message : "Could not load complete evidence."
            }
          }));
        }
      }
    }

    void loadEvidence();
  }, [projectId, selectedCell, selectedCellId]);

  function closeEvidencePanel(): void {
    if (openFrameRef.current) {
      window.cancelAnimationFrame(openFrameRef.current);
      openFrameRef.current = null;
    }

    setPanelVisible(false);
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
    }

    closeTimerRef.current = window.setTimeout(() => {
      setSelected(null);
      closeTimerRef.current = null;
    }, 180);
  }

  function selectCell(rowId: number, cell: ProjectMatrixCellDetails): void {
    setReviewError(null);
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (openFrameRef.current) {
      window.cancelAnimationFrame(openFrameRef.current);
      openFrameRef.current = null;
    }

    setSelected({ rowId, cellId: cell.id });
    if (selected && panelVisible) {
      return;
    }

    setPanelVisible(false);
    openFrameRef.current = window.requestAnimationFrame(() => {
      setPanelVisible(true);
      openFrameRef.current = null;
    });
  }

  function selectFilter(filter: MatrixFilter): void {
    setActiveFilter(filter);
    if (selectedDetails && !rowMatchesFilters(selectedDetails.row, {
      status: filter,
      documentId: activeDocumentId,
      reviewer: activeReviewerFilter
    })) {
      closeEvidencePanel();
    }
  }

  function selectDocument(documentId: string): void {
    setActiveDocumentId(documentId);
    if (selectedDetails && !rowMatchesFilters(selectedDetails.row, {
      status: activeFilter,
      documentId,
      reviewer: activeReviewerFilter
    })) {
      closeEvidencePanel();
    }
  }

  function selectReviewerFilter(reviewerFilter: MatrixReviewerFilter): void {
    setActiveReviewerFilter(reviewerFilter);
    if (selectedDetails && !rowMatchesFilters(selectedDetails.row, {
      status: activeFilter,
      documentId: activeDocumentId,
      reviewer: reviewerFilter
    })) {
      closeEvidencePanel();
    }
  }

  async function setReviewDecision(decision: ReviewDecision): Promise<void> {
    if (!selectedDetails) {
      return;
    }

    setSavingCellId(selectedDetails.cell.id);
    setReviewError(null);

    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/matrix/cells/${encodeURIComponent(selectedDetails.cell.id)}/review`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          reviewerStatus: reviewerStatusFromDecision(decision)
        })
      });
      const body = await response.json() as ProjectMatrixCellReviewApiResponse;
      if (!response.ok || !body.data?.cell) {
        throw new Error(body.error ?? "Could not update project matrix review.");
      }

      const updatedCell = body.data.cell;
      setRows((currentRows) => currentRows.map((row) => {
        if (row.id !== selectedDetails.row.id) {
          return row;
        }

        const cells = row.cells.map((cell) => cell.id === updatedCell.id ? updatedCell : cell);
        return {
          ...row,
          cells,
          status: rowStatusFromCells(cells, row.missingCellCount),
          reviewSummary: buildReviewSummary(cells, row.missingCellCount),
          updatedAt: latestCellTimestamp(cells)
        };
      }));
      setTraceByCellId((current) => ({
        ...current,
        [updatedCell.id]: {
          status: "idle",
          events: [],
          error: null
        }
      }));
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "Could not update project matrix review.");
    } finally {
      setSavingCellId(null);
    }
  }

  return (
    <section className="mt-8 min-w-0 text-[#171717]" aria-label={`${projectName} matrix`}>
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          {MATRIX_FILTERS.map((filter) => {
            const active = activeFilter === filter.value;

            return (
              <button
                key={filter.value}
                type="button"
                aria-pressed={active}
                onClick={() => selectFilter(filter.value)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                  active
                    ? "border-[#d8d8d8] bg-[#f2f2f2] text-[#171717]"
                    : "border-[#e4e4e4] bg-white text-[#62625e] hover:border-[#cfcac1] hover:text-[#20201f]"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${filterDotClass(filter.value)}`} aria-hidden="true" />
                {filter.label}
                <span className={`font-mono text-[11px] ${active ? "text-[#171717]" : "text-[#8a8a8a]"}`}>
                  {filterCount(rows, filter.value)}
                </span>
              </button>
            );
          })}
          <select
            aria-label="Filter matrix by document"
            value={activeDocumentId}
            onChange={(event) => selectDocument(event.currentTarget.value)}
            className="h-8 rounded-full border border-[#e4e4e4] bg-white px-3 text-[12px] font-medium text-[#62625e] transition hover:border-[#cfcac1] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
          >
            <option value="all">All documents</option>
            {documentOptions.map((document) => (
              <option key={document.documentId} value={document.documentId}>
                {document.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter matrix by reviewer state"
            value={activeReviewerFilter}
            onChange={(event) => selectReviewerFilter(event.currentTarget.value as MatrixReviewerFilter)}
            className="h-8 rounded-full border border-[#e4e4e4] bg-white px-3 text-[12px] font-medium text-[#62625e] transition hover:border-[#cfcac1] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
          >
            {MATRIX_REVIEWER_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>
                {filter.label}
              </option>
            ))}
          </select>
        </div>
        <div className="text-right text-[12px] leading-5 text-[#77736d]">
          <p>
            {matrixData.generatedCellCount} of {matrixData.plannedCellCount} cells generated
            {matrixData.missingCellCount > 0 ? ` - ${matrixData.missingCellCount} pending` : ""}
          </p>
          {isRefreshingMatrix ? <p className="text-[#8a8882]">Refreshing matrix</p> : null}
          {matrixError ? <p className="text-red-700">{matrixError}</p> : null}
        </div>
      </div>

      <div className="min-h-[520px] min-w-0">
        <div className="min-w-0 flex-1 overflow-x-auto rounded-[10px] border border-[#e4e4e4] bg-white [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <table
            className="w-full table-fixed border-separate border-spacing-0"
            style={{ minWidth: `${matrixTableMinWidth(questions.length)}px` }}
          >
            <colgroup>
              <col className="w-[42px]" />
              <col className="w-[230px]" />
              <col className="w-[130px]" />
              {questions.length > 0 ? questions.map((question) => <col key={question.id} className="w-[230px]" />) : <col className="w-[230px]" />}
              <col className="w-[150px]" />
            </colgroup>
            <thead>
              <tr>
                {["#", "Document", "Type"].map((heading, index) => (
                  <th
                    key={heading}
                    className={`sticky top-0 z-20 border-b border-r border-[#e4e4e4] bg-[#f8f7f5] px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a] ${index === 0 ? "left-0 z-30" : ""}`}
                  >
                    {heading}
                  </th>
                ))}
                {questions.length > 0 ? questions.map((question) => (
                  <th
                    key={question.id}
                    className="sticky top-0 z-20 border-b border-r border-[#e4e4e4] bg-[#f8f7f5] px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]"
                  >
                    <span className="block truncate">{question.label}</span>
                  </th>
                )) : (
                  <th className="sticky top-0 z-20 border-b border-r border-[#e4e4e4] bg-[#f8f7f5] px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]">
                    Checklist
                  </th>
                )}
                <th className="sticky top-0 z-20 border-b border-[#e4e4e4] bg-[#f8f7f5] px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]">
                  Review
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={questions.length + 4} className="h-[360px] border-b border-[#e4e4e4] bg-white px-6 text-center align-middle">
                    <p className="text-[13px] font-medium text-[#343431]">
                      {rows.length === 0 ? "No project documents in this matrix." : "No project matrix rows match this filter."}
                    </p>
                    <p className="mt-2 text-[12px] leading-5 text-[#77736d]">
                      {rows.length === 0 ? "Add project documents to populate the matrix." : "Adjust the status, document, or reviewer filters."}
                    </p>
                  </td>
                </tr>
              ) : filteredRows.map((row) => (
                <tr key={`${row.projectDocumentId ?? row.projectRunDocumentId ?? row.documentId}-${row.id}`} className="group/row">
                  <td className="sticky left-0 z-10 border-b border-r border-[#e4e4e4] bg-white px-3.5 py-3 align-top font-mono text-[11px] text-[#8a8a8a] group-hover/row:bg-[#fafafa]">
                    {String(row.id).padStart(2, "0")}
                  </td>
                  <td className="border-b border-r border-[#e4e4e4] bg-white px-3.5 py-3 align-top text-[12.5px] group-hover/row:bg-[#fafafa]">
                    <div className="flex items-start gap-2">
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8a8a8a]" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold leading-[1.4] text-[#20201f]">{row.document}</span>
                        <span className="mt-1 block truncate text-[11px] leading-4 text-[#77736d]">{row.entity}</span>
                      </span>
                    </div>
                  </td>
                  <td className="border-b border-r border-[#e4e4e4] bg-white px-3.5 py-3 align-top group-hover/row:bg-[#fafafa]">
                    <span className="inline-flex whitespace-nowrap rounded-full bg-[rgba(83,128,245,0.14)] px-2 py-1 text-[11px] font-medium text-[#5380F5]">
                      {row.type}
                    </span>
                  </td>
                  {(questions.length > 0 ? questions : [{ id: "empty", key: "empty", label: "Checklist", prompt: "", position: 1 }]).map((question) => {
                    const cell = findCellForQuestion(row, question.id);
                    const isSelected = Boolean(cell && selected?.rowId === row.id && selected.cellId === cell.id);

                    return (
                      <td key={question.id} className="border-b border-r border-[#e4e4e4] bg-white px-3.5 py-3 align-top text-[12.5px] group-hover/row:bg-[#fafafa]">
                        {cell ? (
                          <button
                            type="button"
                            aria-label={`Open evidence and trace for ${question.label} in ${row.document}`}
                            onClick={() => selectCell(row.id, cell)}
                            className={`block min-h-[126px] w-full rounded-md px-2 py-2 text-left transition hover:bg-[#f8f7f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] ${
                              isSelected ? "bg-[#f8f7f5]" : ""
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${findingDotClass(toFindingStatus(cell))}`} aria-hidden="true" />
                              <span className="min-w-0 truncate font-semibold text-[#20201f]">{statusLabel(toFindingStatus(cell))}</span>
                              <span className={`ml-auto inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${reviewStatusPillClass(cell.reviewerStatus)}`}>
                                {reviewStatusLabel(cell.reviewerStatus)}
                              </span>
                            </span>
                            <span className={`mt-2 line-clamp-3 block leading-[1.5] ${cell.status === "NOT_FOUND" ? "italic text-[#8a8a8a]" : "text-[#62625e]"}`}>
                              {cell.answer}
                            </span>
                            <span className="mt-2 block font-mono text-[10.5px] leading-4 text-[#8a8a8a]">
                              {cell.confidence === null ? "Confidence not available" : `${Math.round(cell.confidence * 100)}% confidence`}
                              {` - ${cell.evidenceCount} evidence`}
                            </span>
                          </button>
                        ) : (
                          <div className="min-h-[126px] rounded-md border border-dashed border-[#e4e4e4] bg-[#fbfaf8] px-3 py-3">
                            <span className="inline-flex rounded-full bg-[rgba(240,169,61,0.14)] px-2.5 py-1 text-[11px] font-medium text-[#b97816]">
                              {row.runState === "processing" ? "Processing" : row.runState === "failed" ? "Failed" : "Empty"}
                            </span>
                            <p className="mt-3 line-clamp-4 text-[12px] leading-5 text-[#77736d]">{missingCellSummary(row)}</p>
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="border-b border-[#e4e4e4] bg-white px-3.5 py-3 align-top group-hover/row:bg-[#fafafa]">
                    <div className="flex min-w-[120px] flex-col items-start gap-2">
                      <StatusPill status={row.status} />
                      <span className="text-[11px] leading-4 text-[#62625e]">{row.reviewSummary}</span>
                      {row.updatedAt ? (
                        <span className="whitespace-nowrap font-mono text-[10.5px] text-[#8a8a8a]">Updated {formatRelativeTime(row.updatedAt)}</span>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selectedDetails ? (
        <aside
          className={`fixed bottom-4 right-4 top-20 z-50 flex w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-[14px] border border-[#dedbd4] bg-white text-[#20201f] shadow-[0_24px_70px_rgba(15,23,42,0.18)] transition duration-200 ease-out sm:bottom-6 sm:right-6 sm:top-24 ${
            panelVisible ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-6 opacity-0"
          }`}
          aria-label="Finding evidence and trace panel"
        >
          <div className="flex items-start gap-3 border-b border-[#e4e4e4] px-4 py-4">
            <div className="min-w-0 flex-1">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]">
                {selectedDetails.row.entity}
              </p>
              <h2 className="text-[14px] font-semibold leading-[1.4] text-[#20201f]">{selectedDetails.question.label}</h2>
            </div>
            <button
              type="button"
              aria-label="Close evidence panel"
              onClick={closeEvidencePanel}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8a8a8a] transition hover:bg-[#f1f0ed] hover:text-[#20201f] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <section>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]">Finding</p>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={toFindingStatus(selectedDetails.cell)} />
                <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-medium ${reviewStatusPillClass(selectedDetails.cell.reviewerStatus)}`}>
                  {reviewStatusLabel(selectedDetails.cell.reviewerStatus)}
                </span>
              </div>
              <p className="mt-3 text-[13px] leading-[1.6] text-[#343431]">{selectedDetails.cell.answer}</p>
              {selectedDetails.cell.rationale ? (
                <p className="mt-2 text-[12.5px] leading-[1.6] text-[#62625e]">{selectedDetails.cell.rationale}</p>
              ) : null}
              {selectedDetails.cell.reviewerNote ? (
                <p className="mt-3 rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3 py-2 text-[12.5px] leading-[1.6] text-[#62625e]">
                  {selectedDetails.cell.reviewerNote}
                </p>
              ) : null}
              {selectedDetails.cell.reviewedAt ? (
                <p className="mt-2 font-mono text-[10.5px] text-[#8a8a8a]">
                  Reviewed {formatRelativeTime(selectedDetails.cell.reviewedAt)}
                </p>
              ) : null}
              <a
                href={sourceDocumentHref(selectedDetails.cell.documentId)}
                className="mt-3 inline-flex items-center gap-1.5 text-[12px] font-medium text-[#4f6fd8] transition hover:text-[#2749b6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Source document
              </a>
            </section>

            <section className="mt-5">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]">Evidence</p>
                <span className="font-mono text-[10.5px] text-[#8a8a8a]">
                  {selectedEvidence && selectedEvidence.status === "loaded"
                    ? `${selectedEvidence.verifiedEvidenceCount}/${selectedEvidence.evidenceCount} verified`
                    : "Loading complete evidence"}
                </span>
              </div>
              {!selectedEvidence || selectedEvidence.status === "idle" || selectedEvidence.status === "loading" ? (
                <p className="rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3.5 py-3 text-[12.5px] leading-[1.6] text-[#62625e]">
                  Loading complete evidence records...
                </p>
              ) : selectedEvidence.status === "error" ? (
                <p className="rounded-md border border-[#f1b4b6] bg-[rgba(235,92,97,0.08)] px-3 py-2 text-[12px] leading-5 text-[#a7353b]">
                  {selectedEvidence.error}
                </p>
              ) : selectedEvidence.evidence.length > 0 ? (
                <div className="space-y-3">
                  {selectedEvidence.evidence.map((evidence) => (
                    <div key={evidence.id} className="rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3.5 py-3">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <span className="font-mono text-[10.5px] text-[#8a8a8a]">#{evidence.citationIndex}</span>
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                          evidence.verified
                            ? "bg-[rgba(52,196,139,0.13)] text-[#249c6b]"
                            : "bg-[rgba(240,169,61,0.14)] text-[#b97816]"
                        }`}>
                          {evidence.verified ? <ShieldCheck className="h-3 w-3" aria-hidden="true" /> : <ShieldQuestion className="h-3 w-3" aria-hidden="true" />}
                          {evidence.verified ? "Verified" : "Unverified"}
                        </span>
                      </div>
                      <blockquote className="border-l-2 border-[#5380F5] pl-3 text-[12.5px] italic leading-[1.6] text-[#62625e]">
                        <span aria-hidden="true">&quot;</span>
                        {evidence.quotedText}
                        <span aria-hidden="true">&quot;</span>
                      </blockquote>
                      <p className="mt-2 flex items-start gap-1.5 font-mono text-[11px] leading-[1.5] text-[#8a8a8a]">
                        <FileText className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{selectedDetails.row.document}, {formatEvidenceLocation(evidence)}</span>
                      </p>
                      <p className="mt-1 font-mono text-[10.5px] leading-4 text-[#8a8a8a]">
                        hash {formatEvidenceHash(evidence.chunkContentHash)}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3.5 py-3 text-[12.5px] leading-[1.6] text-[#62625e]">
                  No project evidence records were persisted for this checklist item.
                </p>
              )}
            </section>

            <section className="mt-5">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-[#8a8a8a]">Workflow trace</p>
                {selectedTrace ? (
                  <span className="font-mono text-[10.5px] text-[#8a8a8a]">{selectedTrace.events.length} events</span>
                ) : null}
              </div>
              {!selectedTrace || selectedTrace.status === "idle" || selectedTrace.status === "loading" ? (
                <p className="rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3.5 py-3 text-[12.5px] leading-[1.6] text-[#62625e]">
                  Loading workflow trace...
                </p>
              ) : selectedTrace.status === "error" ? (
                <p className="rounded-md border border-[#f1b4b6] bg-[rgba(235,92,97,0.08)] px-3 py-2 text-[12px] leading-5 text-[#a7353b]">
                  {selectedTrace.error}
                </p>
              ) : selectedTrace.events.length > 0 ? (
                <ol className="space-y-2">
                  {selectedTrace.events.map((event) => (
                    <li key={event.id} className="rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3.5 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 text-[12.5px] font-semibold leading-5 text-[#20201f]">{event.title}</p>
                        <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${traceStatusPillClass(event.status)}`}>
                          {event.status.toLowerCase()}
                        </span>
                      </div>
                      <p className="mt-1 text-[12px] leading-5 text-[#62625e]">{event.summary}</p>
                      <p className="mt-2 font-mono text-[10.5px] text-[#8a8a8a]">
                        Step {event.sequence} - {formatRelativeTime(event.occurredAt)}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="rounded-md border border-[#e4e4e4] bg-[#fbfaf8] px-3.5 py-3 text-[12.5px] leading-[1.6] text-[#62625e]">
                  No workflow trace events were found for this cell.
                </p>
              )}
            </section>

            {reviewError ? (
              <p className="mt-4 rounded-md border border-[#f1b4b6] bg-[rgba(235,92,97,0.08)] px-3 py-2 text-[12px] leading-5 text-[#a7353b]">
                {reviewError}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-3 gap-2 border-t border-[#e4e4e4] px-4 py-3">
            <button
              type="button"
              aria-pressed={selectedReview === "approved"}
              disabled={isSavingSelected}
              onClick={() => {
                void setReviewDecision("approved");
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] ${
                selectedReview === "approved"
                  ? "border-[#34C48B]/40 bg-[rgba(52,196,139,0.13)] text-[#249c6b]"
                  : "border-[#e4e4e4] bg-white text-[#62625e] hover:bg-[#f8f7f5] hover:text-[#20201f]"
              }`}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Approve
            </button>
            <button
              type="button"
              aria-label="Mark needs review"
              aria-pressed={selectedReview === "needs-review"}
              disabled={isSavingSelected}
              onClick={() => {
                void setReviewDecision("needs-review");
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] ${
                selectedReview === "needs-review"
                  ? "border-[#F0A93D]/40 bg-[rgba(240,169,61,0.14)] text-[#b97816]"
                  : "border-[#e4e4e4] bg-white text-[#62625e] hover:bg-[#f8f7f5] hover:text-[#20201f]"
              }`}
            >
              <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Needs review</span>
            </button>
            <button
              type="button"
              aria-pressed={selectedReview === "rejected"}
              disabled={isSavingSelected}
              onClick={() => {
                void setReviewDecision("rejected");
              }}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] ${
                selectedReview === "rejected"
                  ? "border-[#EB5C61]/40 bg-[rgba(235,92,97,0.14)] text-[#c93f45]"
                  : "border-[#e4e4e4] bg-white text-[#62625e] hover:bg-[#f8f7f5] hover:text-[#20201f]"
              }`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Reject
            </button>
          </div>
        </aside>
      ) : null}
    </section>
  );
}
