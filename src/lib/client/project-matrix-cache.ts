import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import type {
  ProjectMatrixCellDetails,
  ProjectMatrixData,
  ProjectMatrixQuestion,
  ProjectMatrixResponse
} from "@/types/api";

type ProjectMatrixEvidence = ProjectMatrixCellDetails["evidence"][number];
type ProjectMatrixCacheEntry =
  | {
      status: "loading";
      promise: Promise<ProjectMatrixData>;
    }
  | {
      status: "loaded";
      data: ProjectMatrixData;
    };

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
const projectMatrixDataCache = new Map<string, ProjectMatrixCacheEntry>();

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

export function isProjectMatrixData(value: unknown): value is ProjectMatrixData {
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

export function isProjectMatrixResponse(value: unknown): value is ProjectMatrixResponse {
  return isObject(value) && typeof value.projectId === "string" && isProjectMatrixData(value.matrix);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error("Project matrix response was not valid JSON.");
  }
}

async function fetchProjectMatrixData(projectId: string): Promise<ProjectMatrixData> {
  const payload = await fetch(`/api/projects/${encodeURIComponent(projectId)}/matrix`, {
    cache: "no-store",
    method: "GET"
  }).then(readJson);

  if (!isApiSuccessResponse(payload, isProjectMatrixResponse)) {
    throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load project matrix.");
  }

  return payload.data.matrix;
}

export function getCachedProjectMatrixData(projectId: string): ProjectMatrixData | null {
  const entry = projectMatrixDataCache.get(projectId);
  return entry?.status === "loaded" ? entry.data : null;
}

export function rememberProjectMatrixData(projectId: string, data: ProjectMatrixData): void {
  projectMatrixDataCache.set(projectId, {
    status: "loaded",
    data
  });
}

export function clearProjectMatrixDataCache(projectId?: string): void {
  if (projectId) {
    projectMatrixDataCache.delete(projectId);
    return;
  }

  projectMatrixDataCache.clear();
}

export function loadProjectMatrixData(projectId: string, options: { force?: boolean } = {}): Promise<ProjectMatrixData> {
  const cached = projectMatrixDataCache.get(projectId);
  if (!options.force && cached?.status === "loaded") {
    return Promise.resolve(cached.data);
  }

  if (!options.force && cached?.status === "loading") {
    return cached.promise;
  }

  const promise = fetchProjectMatrixData(projectId)
    .then((data) => {
      const entry = projectMatrixDataCache.get(projectId);
      if (entry?.status === "loading" && entry.promise === promise) {
        rememberProjectMatrixData(projectId, data);
      }

      return data;
    })
    .catch((error: unknown) => {
      const entry = projectMatrixDataCache.get(projectId);
      if (entry?.status === "loading" && entry.promise === promise) {
        projectMatrixDataCache.delete(projectId);
      }

      throw error;
    });

  projectMatrixDataCache.set(projectId, {
    status: "loading",
    promise
  });

  return promise;
}

export function prefetchProjectMatrixData(projectId: string): void {
  void loadProjectMatrixData(projectId).catch(() => undefined);
}
