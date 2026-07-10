"use client";

import { startTransition, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Clock3,
  FileText,
  Grid2X2,
  Loader2,
  Lock,
  RefreshCw,
  Share2,
  Sparkles,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { useAdaptivePolling } from "@/lib/client/adaptive-polling";
import type {
  AgentChatMessage,
  AgentCitation,
  AskDocumentQuestionResponse,
  ChecklistFindingCitation,
  ChecklistFindingCitationsResponse,
  ChecklistFindingDetails,
  ChecklistFindingListItem,
  ChecklistFindingListResponse,
  ChecklistRunDetails,
  ChecklistRunSummary,
  DeleteDocumentResponse,
  DocumentDetails,
  DocumentWorkspaceStatus,
  LatestChecklistRunSummaryResponse,
  LatestChecklistRunWorkspaceResponse,
  QueueHealthResponse,
  QueueExtractionResponse,
  RunDocumentChecklistResponse,
  UpdateChecklistFindingReviewResponse
} from "@/types/api";

type DocumentDetailClientProps = {
  initialDocument: DocumentDetails;
  initialQueueHealth?: QueueHealthResponse | null;
};

type VerificationStatus = ChecklistFindingDetails["status"];
type VerificationFilter = "all" | VerificationStatus;
type ChecklistStartStage = {
  id: "start" | "readiness" | "queue" | "wait";
  label: string;
  description: string;
};

const DOCUMENT_POLL_BASE_INTERVAL_MS = 2_500;
const DOCUMENT_POLL_MAX_INTERVAL_MS = 30_000;
const CHECKLIST_FINDING_PAGE_SIZE = 50;
const CHECKLIST_START_STAGE_MS = 2200;
const CHECKLIST_START_STAGES = [
  {
    id: "start",
    label: "Starting checklist run",
    description: "Creating the run request and checking access to this document."
  },
  {
    id: "readiness",
    label: "Verifying indexed evidence",
    description: "Confirming extracted chunks are ready for cited retrieval."
  },
  {
    id: "queue",
    label: "Queueing verification agent",
    description: "Persisting the run and handing checklist work to the worker."
  },
  {
    id: "wait",
    label: "Waiting for first findings",
    description: "Polling will continue as cited findings are persisted."
  }
] as const satisfies readonly ChecklistStartStage[];
const PROCESSING_STATUSES = new Set<DocumentDetails["status"]>(["PENDING", "PROCESSING"]);
const VALID_STATUSES = new Set<DocumentDetails["status"]>(["PENDING", "PROCESSING", "EXTRACTED", "FAILED"]);
const VALID_PROCESSING_STAGES = new Set<DocumentDetails["processingState"]["currentStage"]>([
  "QUEUED",
  "TEXT_EXTRACTION",
  "CHUNKING",
  "EMBEDDING_INDEXING",
  "METADATA_EXTRACTION",
  "READY_FOR_CHECKLIST"
]);
const VALID_PROCESSING_STAGE_STATUSES = new Set<DocumentDetails["processingState"]["stageStatus"]>([
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "SKIPPED"
]);
const VALID_DOCUMENT_TYPES = new Set<DocumentDetails["documentType"]>(["CONTRACT", "INVOICE", "REPORT", "FINANCIAL_STATEMENT", "UNKNOWN"]);
const VALID_ARTIFACT_TYPES = new Set<DocumentDetails["artifacts"][number]["type"]>([
  "SUMMARY",
  "KEY_CLAUSES",
  "DATA_TABLE",
  "HTML_REPORT",
  "RISK_FLAGS"
]);
const VALID_AGENT_ROLES = new Set<AgentChatMessage["role"]>(["user", "assistant"]);
const VALID_CHECKLIST_RUN_STATUSES = new Set<ChecklistRunDetails["status"]>(["RUNNING", "COMPLETED", "FAILED"]);
const VALID_FINDING_STATUSES = new Set<VerificationStatus>(["FOUND", "AT_RISK", "NEEDS_REVIEW", "NOT_FOUND"]);
const VALID_CHECKLIST_EXECUTION_STATUSES = new Set<ChecklistFindingDetails["executionStatus"]>(["COMPLETED", "FAILED"]);
const VALID_RISK_LEVELS = new Set<ChecklistFindingDetails["riskLevel"]>(["NONE", "LOW", "MEDIUM", "HIGH", "UNKNOWN"]);
const VALID_REVIEWER_STATUSES = new Set<ChecklistFindingDetails["reviewerStatus"]>(["PENDING", "APPROVED", "REJECTED", "NEEDS_REVIEW"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function subscribeToHydrationStore(): () => void {
  return () => undefined;
}

function getClientHydrationSnapshot(): boolean {
  return true;
}

function getServerHydrationSnapshot(): boolean {
  return false;
}

function isDocumentStatus(value: unknown): value is DocumentDetails["status"] {
  return typeof value === "string" && VALID_STATUSES.has(value as DocumentDetails["status"]);
}

function isDocumentType(value: unknown): value is DocumentDetails["documentType"] {
  return typeof value === "string" && VALID_DOCUMENT_TYPES.has(value as DocumentDetails["documentType"]);
}

function isProjectReference(value: unknown): value is NonNullable<DocumentDetails["project"]> {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string";
}

function isArtifactType(value: unknown): value is DocumentDetails["artifacts"][number]["type"] {
  return typeof value === "string" && VALID_ARTIFACT_TYPES.has(value as DocumentDetails["artifacts"][number]["type"]);
}

function isOptionalString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isOptionalNumber(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isExtractionDetails(value: unknown): value is DocumentDetails["extraction"] {
  if (value === null) {
    return true;
  }

  if (!isRecord(value)) {
    return false;
  }

  return (
    isDocumentType(value.type) &&
    "fields" in value &&
    typeof value.confidence === "number" &&
    typeof value.updatedAt === "string"
  );
}

function isArtifactSummary(value: unknown): value is DocumentDetails["artifacts"][number] {
  if (!isRecord(value)) {
    return false;
  }

  return typeof value.id === "string" && isArtifactType(value.type) && isOptionalString(value.currentVersionId);
}

function isDocumentIndexingProgress(value: unknown): value is DocumentDetails["indexingProgress"] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isNonNegativeInteger(value.totalChunks) &&
    isNonNegativeInteger(value.indexedChunks) &&
    value.indexedChunks <= value.totalChunks
  );
}

function isProcessingStage(value: unknown): value is DocumentDetails["processingState"]["currentStage"] {
  return typeof value === "string" && VALID_PROCESSING_STAGES.has(value as DocumentDetails["processingState"]["currentStage"]);
}

function isProcessingStageStatus(value: unknown): value is DocumentDetails["processingState"]["stageStatus"] {
  return typeof value === "string" && VALID_PROCESSING_STAGE_STATUSES.has(value as DocumentDetails["processingState"]["stageStatus"]);
}

function isProcessingStageMetrics(value: unknown): value is DocumentDetails["processingState"]["stages"][number]["metrics"] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    (value.chunkCount === undefined || isNonNegativeInteger(value.chunkCount)) &&
    (value.indexedChunkCount === undefined || isNonNegativeInteger(value.indexedChunkCount)) &&
    (value.pageCount === undefined || isNonNegativeInteger(value.pageCount)) &&
    (value.provider === undefined || typeof value.provider === "string") &&
    (value.durationMs === undefined || isNonNegativeInteger(value.durationMs))
  );
}

function isProcessingProgress(value: unknown): value is DocumentDetails["processingState"]["progress"] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isNonNegativeInteger(value.totalChunks) &&
    isNonNegativeInteger(value.indexedChunks) &&
    value.indexedChunks <= value.totalChunks &&
    isOptionalNumber(value.pageCount) &&
    isNonNegativeInteger(value.percent) &&
    value.percent <= 100
  );
}

function isProcessingStageDetails(value: unknown): value is DocumentDetails["processingState"]["stages"][number] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isProcessingStage(value.stage) &&
    isProcessingStageStatus(value.status) &&
    isOptionalString(value.startedAt) &&
    isOptionalString(value.completedAt) &&
    isOptionalString(value.failedAt) &&
    isOptionalString(value.heartbeatAt) &&
    typeof value.updatedAt === "string" &&
    isProcessingStageMetrics(value.metrics) &&
    isOptionalString(value.failureReason)
  );
}

function isDocumentProcessingState(value: unknown): value is DocumentDetails["processingState"] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isProcessingStage(value.currentStage) &&
    isProcessingStageStatus(value.stageStatus) &&
    isProcessingProgress(value.progress) &&
    typeof value.retryable === "boolean" &&
    typeof value.stalled === "boolean" &&
    typeof value.message === "string" &&
    Array.isArray(value.stages) &&
    value.stages.every(isProcessingStageDetails)
  );
}

function isAgentCitation(value: unknown): value is AgentCitation {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.chunkId === "string" &&
    typeof value.citationIndex === "number" &&
    typeof value.quotedText === "string" &&
    isOptionalNumber(value.pageNumber) &&
    isOptionalString(value.section) &&
    typeof value.chunkPosition === "number" &&
    isOptionalNumber(value.relevanceScore)
  );
}

function isAgentChatMessage(value: unknown): value is AgentChatMessage {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.role === "string" &&
    VALID_AGENT_ROLES.has(value.role as AgentChatMessage["role"]) &&
    typeof value.content === "string" &&
    typeof value.createdAt === "string" &&
    Array.isArray(value.citations) &&
    value.citations.every(isAgentCitation)
  );
}

function isChecklistRunStatus(value: unknown): value is ChecklistRunDetails["status"] {
  return typeof value === "string" && VALID_CHECKLIST_RUN_STATUSES.has(value as ChecklistRunDetails["status"]);
}

function isFindingStatus(value: unknown): value is VerificationStatus {
  return typeof value === "string" && VALID_FINDING_STATUSES.has(value as VerificationStatus);
}

function isChecklistExecutionStatus(value: unknown): value is ChecklistFindingDetails["executionStatus"] {
  return typeof value === "string" && VALID_CHECKLIST_EXECUTION_STATUSES.has(value as ChecklistFindingDetails["executionStatus"]);
}

function isRiskLevel(value: unknown): value is ChecklistFindingDetails["riskLevel"] {
  return typeof value === "string" && VALID_RISK_LEVELS.has(value as ChecklistFindingDetails["riskLevel"]);
}

function isReviewerStatus(value: unknown): value is ChecklistFindingDetails["reviewerStatus"] {
  return typeof value === "string" && VALID_REVIEWER_STATUSES.has(value as ChecklistFindingDetails["reviewerStatus"]);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isChecklistFindingCitation(value: unknown): value is ChecklistFindingCitation {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.chunkId === "string" &&
    typeof value.citationIndex === "number" &&
    typeof value.quotedText === "string" &&
    isOptionalNumber(value.pageNumber) &&
    isOptionalString(value.section) &&
    typeof value.chunkPosition === "number" &&
    isOptionalNumber(value.relevanceScore) &&
    typeof value.verified === "boolean"
  );
}

function isChecklistFindingDetails(value: unknown): value is ChecklistFindingDetails {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.questionId === "string" &&
    typeof value.questionKey === "string" &&
    typeof value.questionLabel === "string" &&
    typeof value.questionPrompt === "string" &&
    typeof value.questionPosition === "number" &&
    isFindingStatus(value.status) &&
    isChecklistExecutionStatus(value.executionStatus) &&
    isRiskLevel(value.riskLevel) &&
    typeof value.answer === "string" &&
    isOptionalString(value.rationale) &&
    isOptionalNumber(value.confidence) &&
    typeof value.citationQuoteVerified === "boolean" &&
    typeof value.evidenceMissing === "boolean" &&
    isStringArray(value.qualityIssues) &&
    isReviewerStatus(value.reviewerStatus) &&
    isOptionalString(value.reviewerNote) &&
    isOptionalString(value.reviewedBy) &&
    isOptionalString(value.reviewedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    Array.isArray(value.citations) &&
    value.citations.every(isChecklistFindingCitation)
  );
}

function isChecklistFindingCitationPreview(value: unknown): value is ChecklistFindingListItem["primaryCitation"] {
  if (value === null) {
    return true;
  }

  if (!isRecord(value)) {
    return false;
  }

  return (
    isOptionalNumber(value.pageNumber) &&
    isOptionalString(value.section) &&
    typeof value.chunkPosition === "number"
  );
}

function isChecklistFindingListItem(value: unknown): value is ChecklistFindingListItem {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.questionId === "string" &&
    typeof value.questionKey === "string" &&
    typeof value.questionLabel === "string" &&
    typeof value.questionPrompt === "string" &&
    typeof value.questionPosition === "number" &&
    isFindingStatus(value.status) &&
    isChecklistExecutionStatus(value.executionStatus) &&
    isRiskLevel(value.riskLevel) &&
    typeof value.answer === "string" &&
    isOptionalString(value.rationale) &&
    isOptionalNumber(value.confidence) &&
    typeof value.citationQuoteVerified === "boolean" &&
    typeof value.evidenceMissing === "boolean" &&
    isStringArray(value.qualityIssues) &&
    isReviewerStatus(value.reviewerStatus) &&
    isOptionalString(value.reviewerNote) &&
    isOptionalString(value.reviewedBy) &&
    isOptionalString(value.reviewedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    isNonNegativeInteger(value.citationCount) &&
    isNonNegativeInteger(value.verifiedCitationCount) &&
    isChecklistFindingCitationPreview(value.primaryCitation)
  );
}

function isChecklistRunDetails(value: unknown): value is ChecklistRunDetails {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.documentId === "string" &&
    typeof value.templateId === "string" &&
    typeof value.templateKey === "string" &&
    typeof value.templateName === "string" &&
    typeof value.templateVersion === "number" &&
    isChecklistRunStatus(value.status) &&
    isOptionalString(value.failureReason) &&
    typeof value.totalQuestions === "number" &&
    typeof value.completedQuestions === "number" &&
    typeof value.verifiedFindingCount === "number" &&
    typeof value.missingEvidenceCount === "number" &&
    isOptionalNumber(value.citationSupportRate) &&
    isOptionalNumber(value.averageConfidence) &&
    typeof value.startedAt === "string" &&
    isOptionalString(value.completedAt) &&
    isOptionalString(value.failedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    Array.isArray(value.findings) &&
    value.findings.every(isChecklistFindingDetails)
  );
}

function isChecklistRunSummary(value: unknown): value is ChecklistRunSummary {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.documentId === "string" &&
    typeof value.templateId === "string" &&
    typeof value.templateKey === "string" &&
    typeof value.templateName === "string" &&
    typeof value.templateVersion === "number" &&
    isChecklistRunStatus(value.status) &&
    isOptionalString(value.failureReason) &&
    typeof value.totalQuestions === "number" &&
    typeof value.completedQuestions === "number" &&
    typeof value.verifiedFindingCount === "number" &&
    typeof value.missingEvidenceCount === "number" &&
    isOptionalNumber(value.citationSupportRate) &&
    isOptionalNumber(value.averageConfidence) &&
    typeof value.startedAt === "string" &&
    isOptionalString(value.completedAt) &&
    isOptionalString(value.failedAt) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    isNonNegativeInteger(value.findingCount)
  );
}

function isDocumentWorkspaceStatus(value: unknown): value is DocumentWorkspaceStatus {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.fileName === "string" &&
    typeof value.displayName === "string" &&
    isOptionalString(value.description) &&
    (value.project === null || isProjectReference(value.project)) &&
    typeof value.mimeType === "string" &&
    typeof value.sizeBytes === "number" &&
    isDocumentType(value.documentType) &&
    isDocumentStatus(value.status) &&
    typeof value.uploadDate === "string" &&
    typeof value.updatedAt === "string" &&
    (value.contentLoaded === undefined || typeof value.contentLoaded === "boolean") &&
    (value.workspaceLoaded === undefined || typeof value.workspaceLoaded === "boolean") &&
    isOptionalNumber(value.pageCount) &&
    isOptionalString(value.failureReason) &&
    isExtractionDetails(value.extraction) &&
    Array.isArray(value.artifacts) &&
    value.artifacts.every(isArtifactSummary) &&
    typeof value.chunkCount === "number" &&
    isDocumentIndexingProgress(value.indexingProgress) &&
    isDocumentProcessingState(value.processingState)
  );
}

function isLatestChecklistRunSummaryResponse(value: unknown): value is LatestChecklistRunSummaryResponse {
  return (
    isRecord(value) &&
    typeof value.documentId === "string" &&
    (value.run === null || isChecklistRunSummary(value.run))
  );
}

function isChecklistFindingListResponse(value: unknown): value is ChecklistFindingListResponse {
  return (
    isRecord(value) &&
    typeof value.documentId === "string" &&
    typeof value.runId === "string" &&
    Array.isArray(value.findings) &&
    value.findings.every(isChecklistFindingListItem) &&
    isOptionalString(value.nextCursor) &&
    typeof value.hasMore === "boolean"
  );
}

function isLatestChecklistRunWorkspaceResponse(value: unknown): value is LatestChecklistRunWorkspaceResponse {
  if (!isRecord(value)) {
    return false;
  }

  const findings = value.findings;
  return isLatestChecklistRunSummaryResponse(value) && (findings === null || isChecklistFindingListResponse(findings));
}

function isChecklistFindingCitationsResponse(value: unknown): value is ChecklistFindingCitationsResponse {
  return (
    isRecord(value) &&
    typeof value.documentId === "string" &&
    typeof value.findingId === "string" &&
    Array.isArray(value.citations) &&
    value.citations.every(isChecklistFindingCitation)
  );
}

function isDeleteDocumentResponse(value: unknown): value is DeleteDocumentResponse {
  if (!isRecord(value)) {
    return false;
  }

  return typeof value.documentId === "string" && value.deleted === true;
}

function isQueueExtractionResponse(value: unknown): value is QueueExtractionResponse {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.documentId === "string" &&
    typeof value.queued === "boolean" &&
    typeof value.queueMode === "string" &&
    (value.queueMode === "inngest" || value.queueMode === "local-direct")
  );
}

function isAskDocumentQuestionResponse(value: unknown): value is AskDocumentQuestionResponse {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.documentId === "string" &&
    typeof value.conversationId === "string" &&
    isAgentChatMessage(value.userMessage) &&
    isAgentChatMessage(value.assistantMessage)
  );
}

function isRunDocumentChecklistResponse(value: unknown): value is RunDocumentChecklistResponse {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.documentId === "string" &&
    typeof value.queued === "boolean" &&
    typeof value.reused === "boolean" &&
    isChecklistRunDetails(value.run)
  );
}

function isUpdateChecklistFindingReviewResponse(value: unknown): value is UpdateChecklistFindingReviewResponse {
  if (!isRecord(value)) {
    return false;
  }

  return typeof value.documentId === "string" && isChecklistFindingDetails(value.finding);
}

function statusLabel(status: VerificationStatus): string {
  if (status === "AT_RISK") {
    return "At risk";
  }

  if (status === "NEEDS_REVIEW") {
    return "Review";
  }

  if (status === "NOT_FOUND") {
    return "Not found";
  }

  return "Found";
}

function statusPillClass(status: VerificationStatus): string {
  if (status === "AT_RISK") {
    return "bg-[#3a171d] text-[#ff6574]";
  }

  if (status === "NEEDS_REVIEW") {
    return "bg-[#3a2711] text-[#f4af45]";
  }

  if (status === "NOT_FOUND") {
    return "border border-[#2a2d36] bg-transparent text-[#797d89]";
  }

  return "bg-[#06372e] text-[#11d39b]";
}

function statusDotClass(status: VerificationFilter): string {
  if (status === "FOUND") {
    return "bg-[#12d49b]";
  }

  if (status === "AT_RISK") {
    return "bg-[#ff4e67]";
  }

  if (status === "NEEDS_REVIEW") {
    return "bg-[#ffad3d]";
  }

  if (status === "NOT_FOUND") {
    return "bg-[#696e7a]";
  }

  return "bg-[#8b8f99]";
}

function formatSavedTime(value: string): string {
  const elapsedMs = Date.now() - new Date(value).getTime();
  if (elapsedMs >= 0 && elapsedMs < 90 * 1000) {
    return "Saved just now";
  }

  if (elapsedMs >= 0 && elapsedMs < 60 * 60 * 1000) {
    const minutes = Math.max(1, Math.round(elapsedMs / (60 * 1000)));
    return `Saved ${minutes}m ago`;
  }

  return "Saved 2m ago";
}

function getIndexingProgressPercent(progress: DocumentDetails["indexingProgress"]): number {
  if (progress.totalChunks === 0) {
    return 0;
  }

  return Math.round((progress.indexedChunks / progress.totalChunks) * 100);
}

function formatIndexingProgress(progress: DocumentDetails["indexingProgress"]): string {
  if (progress.totalChunks === 0) {
    return "Waiting for chunks to index";
  }

  return `${progress.indexedChunks} / ${progress.totalChunks} chunks indexed`;
}

function getDisplayedCompletedQuestions(run: ChecklistRunSummary): number {
  const completedQuestions = Math.max(run.completedQuestions, run.findingCount, 0);
  if (run.totalQuestions <= 0) {
    return completedQuestions;
  }

  return Math.min(completedQuestions, run.totalQuestions);
}

function formatChecklistRunProgress(run: ChecklistRunSummary): string {
  const completedQuestions = getDisplayedCompletedQuestions(run);
  if (run.totalQuestions <= 0) {
    const unit = completedQuestions === 1 ? "check" : "checks";
    return `${completedQuestions} ${unit} ${run.status.toLowerCase()}`;
  }

  const unit = run.totalQuestions === 1 ? "check" : "checks";
  if (run.status === "FAILED") {
    return `${completedQuestions}/${run.totalQuestions} ${unit} complete, failed`;
  }

  return `${completedQuestions}/${run.totalQuestions} ${unit} complete`;
}

function getChecklistStartStageIndex(elapsedMs: number): number {
  return Math.min(Math.floor(Math.max(elapsedMs, 0) / CHECKLIST_START_STAGE_MS), CHECKLIST_START_STAGES.length - 1);
}

function ChecklistStartProgress({ elapsedMs }: { elapsedMs: number }): JSX.Element {
  const activeIndex = getChecklistStartStageIndex(elapsedMs);
  const activeStage = CHECKLIST_START_STAGES[activeIndex];

  return (
    <section className="mt-4 rounded-[8px] border border-[#d8d8d2] bg-[#f8f8f6] px-3 py-3" aria-label="Checklist run progress" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[12px] font-medium text-[#202020]">{activeStage.label}</p>
          <p className="mt-1 text-[12px] leading-5 text-[#6a6a65]">{activeStage.description}</p>
        </div>
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[#d0d0ca] bg-white px-2.5 font-mono text-[11px] text-[#5f5f5b]">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Stage {activeIndex + 1}/{CHECKLIST_START_STAGES.length}
        </span>
      </div>
      <ol className="mt-3 grid gap-2 md:grid-cols-4">
        {CHECKLIST_START_STAGES.map((stage, index) => {
          const completed = index < activeIndex;
          const active = index === activeIndex;

          return (
            <li key={stage.id} className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                    completed
                      ? "border-[#171717] bg-[#171717] text-white"
                      : active
                        ? "border-[#171717] bg-white text-[#171717]"
                        : "border-[#d2d2cc] bg-white text-[#8a8a84]"
                  }`}
                  aria-hidden="true"
                >
                  {completed ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
                </span>
                <span className={`truncate text-[11px] ${active || completed ? "text-[#202020]" : "text-[#85857f]"}`}>
                  {stage.label}
                </span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#e3e3de]" aria-hidden="true">
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ${completed || active ? "bg-[#171717]" : "bg-transparent"}`}
                  style={{ width: completed ? "100%" : active ? "58%" : "0%" }}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function formatRetryBlocker(message: string, action: string): string {
  const normalized = message.replace(/\.\s*$/, "");
  if (normalized.endsWith("Retry processing")) {
    return `${normalized} before ${action}.`;
  }

  return `${normalized}. Retry processing before ${action}.`;
}

function getFilterCount(items: ChecklistFindingListItem[], filter: VerificationFilter): number {
  if (filter === "all") {
    return items.length;
  }

  return items.filter((item) => item.status === filter).length;
}

function formatFindingNumber(position: number): string {
  return String(position).padStart(2, "0");
}

function formatCitationLabel(finding: ChecklistFindingListItem): string {
  if (finding.executionStatus === "FAILED") {
    return "Execution failed";
  }

  const citation = finding.primaryCitation;
  if (!citation) {
    return "No verified citation";
  }

  const page = citation.pageNumber ? `p.${citation.pageNumber}` : "page unknown";
  return citation.section ? `${citation.section} - ${page}` : page;
}

function formatCitationMeta(citation: ChecklistFindingCitation, documentName: string): string {
  const page = citation.pageNumber ? `page ${citation.pageNumber}` : "page unknown";
  const section = citation.section ? `${citation.section}, ` : "";
  return `${documentName} - ${section}${page}, chunk ${citation.chunkPosition}`;
}

function toChecklistRunSummary(run: ChecklistRunDetails): ChecklistRunSummary {
  return {
    id: run.id,
    documentId: run.documentId,
    templateId: run.templateId,
    templateKey: run.templateKey,
    templateName: run.templateName,
    templateVersion: run.templateVersion,
    status: run.status,
    failureReason: run.failureReason,
    totalQuestions: run.totalQuestions,
    completedQuestions: run.completedQuestions,
    verifiedFindingCount: run.verifiedFindingCount,
    missingEvidenceCount: run.missingEvidenceCount,
    citationSupportRate: run.citationSupportRate,
    averageConfidence: run.averageConfidence,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    failedAt: run.failedAt,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    findingCount: run.findings.length
  };
}

function toChecklistFindingListItem(finding: ChecklistFindingDetails): ChecklistFindingListItem {
  const { citations, ...findingWithoutCitations } = finding;
  const primaryCitation = citations[0] ?? null;

  return {
    ...findingWithoutCitations,
    citationCount: citations.length,
    verifiedCitationCount: citations.filter((citation) => citation.verified).length,
    primaryCitation: primaryCitation
      ? {
          pageNumber: primaryCitation.pageNumber,
          section: primaryCitation.section,
          chunkPosition: primaryCitation.chunkPosition
        }
      : null
  };
}

function mergeDocumentWorkspaceStatus(currentDocument: DocumentDetails, status: DocumentWorkspaceStatus): DocumentDetails {
  return {
    ...currentDocument,
    ...status,
    rawText: currentDocument.rawText,
    recentMessages: currentDocument.recentMessages,
    checklistRun: currentDocument.checklistRun,
    contentLoaded: status.contentLoaded ?? currentDocument.contentLoaded,
    workspaceLoaded: true
  };
}

function formatClockTime(value: string | null): string {
  if (!value) {
    return "-";
  }

  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function queueHealthMessage(
  health: QueueHealthResponse | null | undefined,
  lastQueueMode: QueueExtractionResponse["queueMode"] | null
): string | null {
  if (lastQueueMode === "local-direct") {
    return "Ran locally outside Inngest. The Inngest UI may show 0 events for this retry.";
  }

  if (health?.recentFallback?.status === "running") {
    return "Processing locally outside Inngest. The Inngest UI may show 0 events for this work.";
  }

  if (health?.recentFallback) {
    return "This server observed local fallback. Affected work may not appear in Inngest events.";
  }

  return null;
}

function FilterButton({
  active,
  count,
  filter,
  label,
  onClick
}: {
  active: boolean;
  count: number;
  filter: VerificationFilter;
  label: string;
  onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[12px] transition ${
        active
          ? "border-[#4b78ff] bg-[#202638] text-[#f3f6ff] shadow-[0_0_0_1px_#3f73ff]"
          : "border-[#272a33] bg-[#15161d] text-[#a5a7af] hover:border-[#3a3e4a] hover:text-[#e5e7ee]"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(filter)}`} aria-hidden="true" />
      <span>{label}</span>
      <span className="text-[#747884]">{count}</span>
    </button>
  );
}

function StatusPill({ status }: { status: VerificationStatus }): JSX.Element {
  const label = statusLabel(status);

  return (
    <span className={`dia-status-pill inline-flex h-6 w-fit items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11px] font-medium leading-none ${statusPillClass(status)}`}>
      {status === "FOUND" ? <Check className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      {status === "AT_RISK" ? <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      {status === "NEEDS_REVIEW" ? <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      {status === "NOT_FOUND" ? <X className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      <span className="whitespace-nowrap leading-none">{label}</span>
    </span>
  );
}

function ConfidenceBar({ value }: { value: number | null }): JSX.Element {
  if (value === null) {
    return <span className="text-[12px] text-[#777b86]">—</span>;
  }

  const percentage = Math.round(value * 100);

  return (
    <div className="flex items-center gap-4">
      <span className="w-7 text-[12px] text-[#a8abb4]">{percentage}%</span>
      <span className="relative h-[3px] w-11 overflow-hidden rounded-full bg-[#252936]" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 bg-[#4c7dff]" style={{ width: `${percentage}%` }} />
      </span>
    </div>
  );
}

function ChecklistLoadingRows(): JSX.Element {
  return (
    <>
      {["01", "02", "03", "04", "05", "06"].map((index) => (
        <tr key={index} className="h-[60px] border-b border-[#242733] last:border-b-0">
          <td className="px-4 align-middle font-mono text-[12px] text-[#686d78]">{index}</td>
          <td className="px-4 align-middle">
            <span className="block h-3.5 w-full max-w-[220px] animate-pulse rounded bg-[#20232d]" />
            <span className="mt-2 block h-3 w-28 animate-pulse rounded bg-[#20232d]" />
          </td>
          <td className="px-4 align-middle">
            <span className="block h-3 w-full max-w-[540px] animate-pulse rounded bg-[#20232d]" />
          </td>
          <td className="px-4 align-middle">
            <span className="block h-6 w-20 animate-pulse rounded-full bg-[#20232d]" />
          </td>
          <td className="px-4 align-middle">
            <div className="flex items-center gap-4">
              <span className="block h-3 w-7 animate-pulse rounded bg-[#20232d]" />
              <span className="block h-[3px] w-11 animate-pulse rounded bg-[#20232d]" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function DocumentDetailClient({ initialDocument, initialQueueHealth = null }: DocumentDetailClientProps): JSX.Element {
  const initialChecklistFindings = initialDocument.checklistRun?.findings.map(toChecklistFindingListItem) ?? [];
  const router = useRouter();
  const [document, setDocument] = useState<DocumentDetails>(initialDocument);
  const [messages, setMessages] = useState<AgentChatMessage[]>(initialDocument.recentMessages);
  const [checklistRunSummary, setChecklistRunSummary] = useState<ChecklistRunSummary | null>(
    initialDocument.checklistRun ? toChecklistRunSummary(initialDocument.checklistRun) : null
  );
  const [checklistFindings, setChecklistFindings] = useState<ChecklistFindingListItem[]>(initialChecklistFindings);
  const [checklistFindingsLoaded, setChecklistFindingsLoaded] = useState(Boolean(initialDocument.checklistRun) || initialDocument.status !== "EXTRACTED");
  const [checklistFindingsNextCursor, setChecklistFindingsNextCursor] = useState<string | null>(null);
  const [hasMoreChecklistFindings, setHasMoreChecklistFindings] = useState(false);
  const [isLoadingChecklistFindings, setIsLoadingChecklistFindings] = useState(false);
  const [findingCitationsById, setFindingCitationsById] = useState<Record<string, ChecklistFindingCitation[]>>(() => {
    const initialCitations: Record<string, ChecklistFindingCitation[]> = {};
    for (const finding of initialDocument.checklistRun?.findings ?? []) {
      initialCitations[finding.id] = finding.citations;
    }
    return initialCitations;
  });
  const [loadingCitationFindingId, setLoadingCitationFindingId] = useState<string | null>(null);
  const [citationError, setCitationError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [activeFilter, setActiveFilter] = useState<VerificationFilter>("all");
  const [selectedItem, setSelectedItem] = useState<ChecklistFindingListItem | null>(null);
  const [reviewerNote, setReviewerNote] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [isRunningChecklist, setIsRunningChecklist] = useState(false);
  const [checklistStartElapsedMs, setChecklistStartElapsedMs] = useState(0);
  const [checklistRunError, setChecklistRunError] = useState<string | null>(null);
  const [updatingReviewStatus, setUpdatingReviewStatus] = useState<ChecklistFindingDetails["reviewerStatus"] | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(initialDocument.workspaceLoaded === false);
  const hasHydrated = useSyncExternalStore(subscribeToHydrationStore, getClientHydrationSnapshot, getServerHydrationSnapshot);
  const [pollError, setPollError] = useState<string | null>(null);
  const [lastQueueMode, setLastQueueMode] = useState<QueueExtractionResponse["queueMode"] | null>(null);
  const previousDocumentStatusRef = useRef<DocumentDetails["status"]>(initialDocument.status);
  const initialWorkspaceHydratedRef = useRef(initialDocument.workspaceLoaded !== false);
  const indexingProgress = document.indexingProgress;
  const processingState = document.processingState;
  const indexingProgressText = formatIndexingProgress(indexingProgress);
  const indexingProgressPercent = getIndexingProgressPercent(indexingProgress);
  const isIndexed = indexingProgress.totalChunks > 0 && indexingProgress.indexedChunks === indexingProgress.totalChunks;
  const shouldShowIndexingProgress = indexingProgress.totalChunks > 0;
  const checklistRun = checklistRunSummary;
  const isChecklistRunPolling = checklistRun?.status === "RUNNING";
  const isFailedChecklistRun = checklistRun?.status === "FAILED";
  const isProcessingStale = processingState.stalled;
  const hasRunningProcessingStage = processingState.stageStatus === "RUNNING";
  const shouldPollDocumentStatus = !isWorkspaceLoading && (PROCESSING_STATUSES.has(document.status) || hasRunningProcessingStage) && !isProcessingStale;
  const shouldPollChecklistRun = !isWorkspaceLoading && isChecklistRunPolling;
  const documentStatusPollResetKey = [
    document.status,
    document.updatedAt,
    processingState.currentStage,
    processingState.stageStatus,
    processingState.progress.percent,
    processingState.progress.indexedChunks
  ].join(":");
  const checklistRunPollResetKey = checklistRun
    ? [
        checklistRun.id,
        checklistRun.status,
        checklistRun.updatedAt,
        checklistRun.completedQuestions,
        checklistRun.verifiedFindingCount,
        checklistRun.missingEvidenceCount
      ].join(":")
    : null;
  const isChecklistWorkspaceLoading = !checklistFindingsLoaded && document.status === "EXTRACTED";
  const canRetryProcessing = processingState.retryable && !isRetrying;
  const canStartNewChecklistRun = !checklistRun || checklistRun.status === "FAILED";
  const checklistUnavailableReason =
    isWorkspaceLoading || (!checklistRun && isChecklistWorkspaceLoading)
      ? "Loading latest checklist status and cited findings."
      : pollError
        ? "Could not load latest checklist status. Refresh before running the checklist."
        : isProcessingStale
          ? formatRetryBlocker(processingState.message, "running the checklist")
          : document.status === "PENDING" || document.status === "PROCESSING"
            ? "Extraction and indexing are still running. Checklist findings unlock after indexed document chunks are ready."
            : document.status === "FAILED"
              ? "Resolve the processing failure before running the checklist."
              : document.status !== "EXTRACTED"
                ? "Checklist runs are available after extraction and indexing complete."
                : !isIndexed
                  ? "This document has no indexed passages yet. Retry processing to build retrieval context."
                  : null;
  const canRunChecklist = canStartNewChecklistRun && checklistUnavailableReason === null && !isRunningChecklist;
  const shouldShowChecklistStartProgress = isRunningChecklist && canStartNewChecklistRun;
  const chatUnavailableReason =
    isProcessingStale
      ? formatRetryBlocker(processingState.message, "asking questions")
      : document.status === "PENDING" || document.status === "PROCESSING"
        ? "Grounded Q&A unlocks after extraction and indexing complete."
        : document.status === "FAILED"
          ? "Resolve the processing failure before asking questions."
          : !isIndexed
            ? "This document has no indexed passages yet. Retry processing to build retrieval context."
            : null;

  const refreshDocumentStatus = useCallback(async (options: { signal?: AbortSignal } = {}): Promise<void> => {
    const response = await fetch(`/api/documents/${document.id}/processing-status`, {
      method: "GET",
      cache: "no-store",
      signal: options.signal
    });
    const payload: unknown = await response.json();

    if (response.ok && isApiSuccessResponse<DocumentWorkspaceStatus>(payload, isDocumentWorkspaceStatus)) {
      startTransition(() => {
        setDocument((currentDocument) => mergeDocumentWorkspaceStatus(currentDocument, payload.data));
        setIsWorkspaceLoading(false);
        setPollError(null);
      });
      return;
    }

    throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not refresh document status.");
  }, [document.id]);

  const refreshLatestChecklistWorkspace = useCallback(async (options: { signal?: AbortSignal } = {}): Promise<LatestChecklistRunWorkspaceResponse> => {
    const searchParams = new URLSearchParams({
      take: String(CHECKLIST_FINDING_PAGE_SIZE)
    });
    const response = await fetch(`/api/documents/${document.id}/checklist-runs/latest/workspace?${searchParams.toString()}`, {
      method: "GET",
      cache: "no-store",
      signal: options.signal
    });
    const payload: unknown = await response.json();

    if (response.ok && isApiSuccessResponse<LatestChecklistRunWorkspaceResponse>(payload, isLatestChecklistRunWorkspaceResponse)) {
      startTransition(() => {
        setChecklistRunSummary(payload.data.run);
        if (payload.data.findings) {
          setChecklistFindings(payload.data.findings.findings);
          setChecklistFindingsLoaded(true);
          setChecklistFindingsNextCursor(payload.data.findings.nextCursor);
          setHasMoreChecklistFindings(payload.data.findings.hasMore);
          setSelectedItem((currentItem) => {
            if (!currentItem) {
              return null;
            }

            return payload.data.findings?.findings.find((finding) => finding.id === currentItem.id) ?? null;
          });
        } else {
          setChecklistFindings([]);
          setChecklistFindingsLoaded(true);
          setChecklistFindingsNextCursor(null);
          setHasMoreChecklistFindings(false);
          setSelectedItem(null);
        }
        setPollError(null);
      });
      return payload.data;
    }

    throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load latest checklist workspace.");
  }, [document.id]);

  const loadChecklistFindings = useCallback(async (options: {
    runId: string;
    cursor?: string | null;
    append?: boolean;
    signal?: AbortSignal;
  }): Promise<void> => {
    const searchParams = new URLSearchParams({
      take: String(CHECKLIST_FINDING_PAGE_SIZE)
    });
    if (options.cursor) {
      searchParams.set("cursor", options.cursor);
    }

    setIsLoadingChecklistFindings(true);
    try {
      const response = await fetch(`/api/documents/${document.id}/checklist-runs/${options.runId}/findings?${searchParams.toString()}`, {
        method: "GET",
        cache: "no-store",
        signal: options.signal
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<ChecklistFindingListResponse>(payload, isChecklistFindingListResponse)) {
        startTransition(() => {
          setChecklistFindings((currentFindings) => {
            if (!options.append) {
              return payload.data.findings;
            }

            const currentIds = new Set(currentFindings.map((finding) => finding.id));
            return [
              ...currentFindings,
              ...payload.data.findings.filter((finding) => !currentIds.has(finding.id))
            ];
          });
          setChecklistFindingsLoaded(true);
          setChecklistFindingsNextCursor(payload.data.nextCursor);
          setHasMoreChecklistFindings(payload.data.hasMore);
          setSelectedItem((currentItem) => {
            if (!currentItem) {
              return null;
            }

            if (payload.data.findings.some((finding) => finding.id === currentItem.id)) {
              return payload.data.findings.find((finding) => finding.id === currentItem.id) ?? currentItem;
            }

            return options.append ? currentItem : null;
          });
          setPollError(null);
        });
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load checklist findings.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }

      setPollError(error instanceof Error ? error.message : "Could not load checklist findings.");
      if (!options.append) {
        setChecklistFindingsLoaded(true);
      }
    } finally {
      setIsLoadingChecklistFindings(false);
    }
  }, [document.id]);

  const loadFindingCitations = useCallback(async (findingId: string, options: { signal?: AbortSignal } = {}): Promise<void> => {
    if (findingCitationsById[findingId]) {
      setCitationError(null);
      setLoadingCitationFindingId((currentFindingId) => (currentFindingId === findingId ? null : currentFindingId));
      return;
    }

    setLoadingCitationFindingId(findingId);
    setCitationError(null);
    try {
      const response = await fetch(`/api/documents/${document.id}/checklist-findings/${findingId}/citations`, {
        method: "GET",
        cache: "no-store",
        signal: options.signal
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<ChecklistFindingCitationsResponse>(payload, isChecklistFindingCitationsResponse)) {
        startTransition(() => {
          setFindingCitationsById((currentCitations) => ({
            ...currentCitations,
            [findingId]: payload.data.citations
          }));
        });
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not load citations.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }

      setCitationError(error instanceof Error ? error.message : "Could not load citations.");
    } finally {
      setLoadingCitationFindingId((currentFindingId) => (currentFindingId === findingId ? null : currentFindingId));
    }
  }, [document.id, findingCitationsById]);

  async function deleteCurrentDocument(): Promise<void> {
    const confirmed = window.confirm("Delete this document and all generated records? This cannot be undone.");
    if (!confirmed) {
      return;
    }

    setIsDeleting(true);
    try {
      const response = await fetch(`/api/documents/${document.id}`, {
        method: "DELETE"
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<DeleteDocumentResponse>(payload, isDeleteDocumentResponse)) {
        toast.success("Document deleted.");
        router.push("/dashboard/documents");
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not delete document.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete document.");
    } finally {
      setIsDeleting(false);
    }
  }

  async function retryProcessing(): Promise<void> {
    setIsRetrying(true);
    try {
      const response = await fetch(`/api/extract/${document.id}`, {
        method: "POST"
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<QueueExtractionResponse>(payload, isQueueExtractionResponse)) {
        setLastQueueMode(payload.data.queueMode);
        toast.success(payload.data.queueMode === "local-direct" ? "Processing completed locally." : "Processing queued.");
        if (!payload.data.queued) {
          router.refresh();
          return;
        }

        startTransition(() => {
          setDocument((currentDocument) => ({
            ...currentDocument,
            status: "PENDING",
            failureReason: null,
            chunkCount: 0,
            indexingProgress: {
              totalChunks: 0,
              indexedChunks: 0
            },
            processingState: {
              currentStage: "QUEUED",
              stageStatus: "RUNNING",
              progress: {
                totalChunks: 0,
                indexedChunks: 0,
                pageCount: null,
                percent: 0
              },
              retryable: false,
              stalled: false,
              message: "Queued for processing",
              stages: []
            },
            rawText: null,
            contentLoaded: false,
            workspaceLoaded: true,
            recentMessages: [],
            checklistRun: null
          }));
          setChecklistRunSummary(null);
          setChecklistFindings([]);
          setChecklistFindingsLoaded(true);
          setChecklistFindingsNextCursor(null);
          setHasMoreChecklistFindings(false);
          setFindingCitationsById({});
          setMessages([]);
          setSelectedItem(null);
          setPollError(null);
          setAskError(null);
          setChecklistRunError(null);
        });
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not retry processing.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not retry processing.");
    } finally {
      setIsRetrying(false);
    }
  }

  async function runChecklist(): Promise<void> {
    if (!canRunChecklist) {
      return;
    }

    setIsRunningChecklist(true);
    setChecklistStartElapsedMs(0);
    setChecklistRunError(null);
    try {
      const response = await fetch(`/api/documents/${document.id}/checklist-runs`, {
        body: JSON.stringify({}),
        headers: {
          "Content-Type": "application/json"
        },
        method: "POST"
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<RunDocumentChecklistResponse>(payload, isRunDocumentChecklistResponse)) {
        const runSummary = toChecklistRunSummary(payload.data.run);
        const findingRows = payload.data.run.findings.map(toChecklistFindingListItem);
        startTransition(() => {
          setDocument((currentDocument) => ({
            ...currentDocument,
            checklistRun: null,
            workspaceLoaded: true,
            updatedAt: payload.data.run.updatedAt
          }));
          setChecklistRunSummary(runSummary);
          setChecklistFindings(findingRows);
          setChecklistFindingsLoaded(true);
          setChecklistFindingsNextCursor(null);
          setHasMoreChecklistFindings(false);
          setFindingCitationsById(() => {
            const citationsByFindingId: Record<string, ChecklistFindingCitation[]> = {};
            for (const finding of payload.data.run.findings) {
              citationsByFindingId[finding.id] = finding.citations;
            }
            return citationsByFindingId;
          });
          setSelectedItem(null);
        });
        toast.success(payload.data.reused ? "Checklist run already queued." : "Checklist run queued.");
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not run checklist.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not run checklist.";
      setChecklistRunError(message);
      toast.error(message);
    } finally {
      setIsRunningChecklist(false);
      setChecklistStartElapsedMs(0);
    }
  }

  async function updateReviewerDecision(reviewerStatus: Exclude<ChecklistFindingDetails["reviewerStatus"], "PENDING">): Promise<void> {
    if (!selectedItem) {
      return;
    }

    setUpdatingReviewStatus(reviewerStatus);
    setReviewError(null);
    try {
      const response = await fetch(`/api/documents/${document.id}/checklist-findings/${selectedItem.id}/review`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          reviewerStatus,
          reviewerNote: reviewerNote.trim().length > 0 ? reviewerNote.trim() : null
        })
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<UpdateChecklistFindingReviewResponse>(payload, isUpdateChecklistFindingReviewResponse)) {
        const updatedFinding = toChecklistFindingListItem(payload.data.finding);
        startTransition(() => {
          setChecklistFindings((currentFindings) =>
            currentFindings.map((finding) => (finding.id === updatedFinding.id ? updatedFinding : finding))
          );
          setFindingCitationsById((currentCitations) => ({
            ...currentCitations,
            [updatedFinding.id]: payload.data.finding.citations
          }));
          setSelectedItem(updatedFinding);
          setReviewerNote(payload.data.finding.reviewerNote ?? "");
        });
        toast.success("Reviewer decision saved.");
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not save reviewer decision.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save reviewer decision.";
      setReviewError(message);
      toast.error(message);
    } finally {
      setUpdatingReviewStatus(null);
    }
  }

  async function askQuestion(): Promise<void> {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || chatUnavailableReason) {
      return;
    }

    setIsAsking(true);
    setAskError(null);
    try {
      const response = await fetch(`/api/documents/${document.id}/questions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          question: trimmedQuestion
        })
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<AskDocumentQuestionResponse>(payload, isAskDocumentQuestionResponse)) {
        setMessages((currentMessages) => [
          ...currentMessages,
          payload.data.userMessage,
          payload.data.assistantMessage
        ]);
        setQuestion("");
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not answer this question.");
    } catch (error) {
      setAskError(error instanceof Error ? error.message : "Could not answer this question.");
    } finally {
      setIsAsking(false);
    }
  }

  const selectedFindingId = selectedItem?.id ?? null;

  useEffect(() => {
    if (!shouldShowChecklistStartProgress) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      setChecklistStartElapsedMs((currentElapsedMs) => currentElapsedMs + 500);
    }, 500);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [shouldShowChecklistStartProgress]);

  useEffect(() => {
    const previousStatus = previousDocumentStatusRef.current;
    previousDocumentStatusRef.current = document.status;

    if (previousStatus !== "EXTRACTED" && document.status === "EXTRACTED") {
      initialWorkspaceHydratedRef.current = false;
      setChecklistFindingsLoaded(false);
    }
  }, [document.status]);

  useEffect(() => {
    if (initialWorkspaceHydratedRef.current && checklistFindingsLoaded) {
      return undefined;
    }

    const shouldLoadChecklistWorkspace = document.status === "EXTRACTED";
    if (!shouldLoadChecklistWorkspace && initialWorkspaceHydratedRef.current) {
      return undefined;
    }

    const abortController = new AbortController();
    let cancelled = false;

    void (async () => {
      if (!shouldLoadChecklistWorkspace) {
        if (initialDocument.workspaceLoaded === false) {
          await refreshDocumentStatus({ signal: abortController.signal });
        }
        initialWorkspaceHydratedRef.current = true;
        setChecklistFindingsLoaded(true);
        return;
      }

      if (initialDocument.workspaceLoaded === false) {
        const statusHydration = refreshDocumentStatus({ signal: abortController.signal });
        try {
          await refreshLatestChecklistWorkspace({ signal: abortController.signal });
          if (!cancelled) {
            setIsWorkspaceLoading(false);
          }
          initialWorkspaceHydratedRef.current = true;
          await statusHydration.catch(() => undefined);
        } catch (error) {
          await statusHydration.catch(() => undefined);
          throw error;
        }
        return;
      }

      await refreshLatestChecklistWorkspace({ signal: abortController.signal });
      initialWorkspaceHydratedRef.current = true;
    })()
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        setPollError(error instanceof Error ? error.message : "Could not load checklist findings.");
      })
      .finally(() => {
        if (!cancelled) {
          setIsWorkspaceLoading(false);
        }
      });

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [checklistFindingsLoaded, document.status, initialDocument.workspaceLoaded, refreshDocumentStatus, refreshLatestChecklistWorkspace]);

  useAdaptivePolling({
    enabled: shouldPollDocumentStatus,
    baseIntervalMs: DOCUMENT_POLL_BASE_INTERVAL_MS,
    maxIntervalMs: DOCUMENT_POLL_MAX_INTERVAL_MS,
    resetKey: documentStatusPollResetKey,
    poll: refreshDocumentStatus,
    onError: (error: unknown) => {
      setPollError(error instanceof Error ? error.message : "Could not refresh document status.");
    }
  });

  useAdaptivePolling({
    enabled: shouldPollChecklistRun && Boolean(checklistRun),
    baseIntervalMs: DOCUMENT_POLL_BASE_INTERVAL_MS,
    maxIntervalMs: DOCUMENT_POLL_MAX_INTERVAL_MS,
    resetKey: checklistRunPollResetKey,
    poll: async ({ signal }) => {
      await refreshLatestChecklistWorkspace({ signal });
    },
    onError: (error: unknown) => {
      setPollError(error instanceof Error ? error.message : "Could not refresh checklist run.");
    }
  });

  useEffect(() => {
    if (!selectedFindingId) {
      return undefined;
    }

    const abortController = new AbortController();
    queueMicrotask(() => {
      void loadFindingCitations(selectedFindingId, { signal: abortController.signal });
    });

    return () => {
      abortController.abort();
    };
  }, [loadFindingCitations, selectedFindingId]);

  const filteredItems = useMemo(() => (
    activeFilter === "all" ? checklistFindings : checklistFindings.filter((item) => item.status === activeFilter)
  ), [activeFilter, checklistFindings]);
  const isAwaitingChecklistFindings = !checklistFindingsLoaded
    && checklistFindings.length === 0
    && (
      isLoadingChecklistFindings
      || Boolean(checklistRun)
      || (document.status === "EXTRACTED" && checklistUnavailableReason === null)
    );
  const shouldShowChecklistLoadingRows = !shouldShowChecklistStartProgress
    && (isWorkspaceLoading || isChecklistWorkspaceLoading || isAwaitingChecklistFindings);
  const shouldShowChecklistEmptyState = !isWorkspaceLoading
    && !isChecklistWorkspaceLoading
    && !shouldShowChecklistLoadingRows
    && (checklistFindingsLoaded || shouldShowChecklistStartProgress || checklistFindings.length > 0)
    && filteredItems.length === 0;
  const foundCount = getFilterCount(checklistFindings, "FOUND");
  const atRiskCount = getFilterCount(checklistFindings, "AT_RISK");
  const needsReviewCount = getFilterCount(checklistFindings, "NEEDS_REVIEW");
  const notFoundCount = getFilterCount(checklistFindings, "NOT_FOUND");
  const selectedId = selectedItem?.id ?? null;
  const selectedCitations = selectedItem ? findingCitationsById[selectedItem.id] ?? [] : [];
  const selectedCitationsLoaded = selectedItem ? Boolean(findingCitationsById[selectedItem.id]) : false;
  const isSelectedCitationLoading = selectedItem ? loadingCitationFindingId === selectedItem.id : false;
  const savedTime = hasHydrated ? formatSavedTime(document.updatedAt) : "Saved";
  const documentStatus = processingState.message;
  const processingStatusMessage = pollError ?? processingState.message;
  const checklistStartStage = shouldShowChecklistStartProgress
    ? CHECKLIST_START_STAGES[getChecklistStartStageIndex(checklistStartElapsedMs)]
    : null;
  const summaryFinding = checklistFindings.find((finding) => finding.status === "AT_RISK")
    ?? checklistFindings.find((finding) => finding.status === "NEEDS_REVIEW")
    ?? checklistFindings[0]
    ?? null;
  const checklistSummary =
    checklistStartStage
      ? `${checklistStartStage.label}. ${checklistStartStage.description}`
      : isWorkspaceLoading || (!checklistRun && isChecklistWorkspaceLoading)
      ? "Loading verified checklist findings and citations."
      : checklistRun?.status === "FAILED"
      ? (checklistRun.failureReason ?? "Checklist run failed. Retry the checklist when processing is ready.")
      : checklistRun
        ? checklistRun.status === "RUNNING"
          ? `${checklistRun.templateName} is running. ${formatChecklistRunProgress(checklistRun)}. Findings will appear here as cited results are persisted.`
          : `${checklistRun.templateName} completed ${getDisplayedCompletedQuestions(checklistRun)} of ${checklistRun.totalQuestions} questions with ${checklistRun.verifiedFindingCount} citation-supported findings and ${checklistRun.missingEvidenceCount} evidence gaps.`
        : checklistUnavailableReason ?? "Ready to run the checklist and create cited findings from owned document chunks.";
  const retryProcessingLabel = isRetrying ? "Re-running processing" : hasRunningProcessingStage && !isProcessingStale ? "Processing" : "Re-run processing";
  const checklistActionLabel = isRunningChecklist ? (isFailedChecklistRun ? "Retrying checklist" : "Running checklist") : isFailedChecklistRun ? "Retry checklist" : "Run checklist";
  const queueMessage = queueHealthMessage(initialQueueHealth, lastQueueMode);
  const documentTitle = document.fileName;
  const breadcrumbProject = document.project && !document.project.isImplicit ? document.project : null;
  const projectHref = breadcrumbProject ? `/dashboard/projects/${encodeURIComponent(breadcrumbProject.id)}` : "/dashboard/documents";

  return (
    <main className="codex-review-ui h-screen min-w-[1080px] overflow-hidden bg-[#090a0d] text-[#eceef4]">
      <div className="grid h-full min-w-0 grid-cols-1">
        <section className="flex min-h-0 min-w-0 flex-col bg-[#0d0e12]">
          <header className="flex h-[70px] shrink-0 items-center justify-between gap-6 border-b border-[#252832] px-6">
            <div className="min-w-0">
              {breadcrumbProject ? (
                <nav className="flex min-w-0 items-center gap-3 text-[14px] leading-5" aria-label="Document breadcrumb">
                  <Link
                    href={projectHref}
                    className="max-w-[280px] shrink-0 truncate font-semibold uppercase text-[#f2f3f6] transition hover:text-white focus:outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-[#477aff]"
                    title={`Back to ${breadcrumbProject.name}`}
                  >
                    {breadcrumbProject.name}
                  </Link>
                  <span className="shrink-0 text-[#626772]" aria-hidden="true">/</span>
                  <h1 className="min-w-0 truncate font-medium text-[#f2f3f6]">
                    {documentTitle}
                  </h1>
                  <span className="hidden h-1 w-1 shrink-0 rounded-full bg-[#3f4450] xl:inline-block" aria-hidden="true" />
                  <span className="hidden shrink-0 text-[11px] text-[#626772] xl:inline">{savedTime}</span>
                </nav>
              ) : (
                <div className="flex min-w-0 items-center gap-3 text-[14px] leading-5">
                  <h1 className="min-w-0 truncate font-medium text-[#f2f3f6]">
                    {documentTitle}
                  </h1>
                  <span className="hidden h-1 w-1 shrink-0 rounded-full bg-[#3f4450] xl:inline-block" aria-hidden="true" />
                  <span className="hidden shrink-0 text-[11px] text-[#626772] xl:inline">{savedTime}</span>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <button
                type="button"
                disabled={!canRetryProcessing}
                onClick={() => void retryProcessing()}
                title={!canRetryProcessing && hasRunningProcessingStage ? "Processing is already running." : undefined}
                className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#2a2d36] bg-[#15161d] px-3 text-[12px] font-medium text-[#f0f1f5] hover:bg-[#1b1d25] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isRetrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                {retryProcessingLabel}
              </button>
              <button
                type="button"
                className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#2a2d36] bg-[#15161d] px-3 text-[12px] font-medium text-[#f0f1f5] hover:bg-[#1b1d25]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Export
              </button>
              <button
                type="button"
                className="inline-flex h-8 items-center gap-2 rounded-[6px] bg-[#477aff] px-3 text-[12px] font-medium text-white hover:bg-[#5a88ff]"
              >
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                Share
              </button>
            </div>
          </header>

          <div className={`grid min-h-0 flex-1 ${selectedItem ? "grid-cols-[minmax(0,1fr)_392px]" : "grid-cols-1"}`}>
            <div className="min-h-0 min-w-0 overflow-auto px-6 py-4">
              {queueMessage ? (
                <section className="mb-4 rounded-[8px] border border-[#3f3320] bg-[#17130e] px-4 py-3 text-[12px] text-[#f5bd66]" aria-label="Queue status">
                  {queueMessage}
                </section>
              ) : null}

              {(hasRunningProcessingStage || document.status === "PENDING" || document.status === "PROCESSING" || document.status === "FAILED" || pollError || document.failureReason) ? (
                <section className="mb-4 rounded-[8px] border border-[#2a2d36] bg-[#15161d] px-4 py-3 text-[12px]" aria-label="Processing status">
                  <div className="flex items-center justify-between gap-4">
                    <p className={processingState.stageStatus === "FAILED" || document.status === "FAILED" || pollError || isProcessingStale ? "text-[#ff7a86]" : "text-[#9fb9ff]"}>
                      {processingStatusMessage}
                    </p>
                    {processingState.retryable ? (
                      <button
                        type="button"
                        disabled={isRetrying}
                        onClick={() => void retryProcessing()}
                        className="inline-flex h-7 items-center gap-2 rounded-[6px] border border-[#2a2d36] px-3 text-[#f0f1f5] disabled:opacity-60"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        Retry processing
                      </button>
                    ) : null}
                  </div>
                  {shouldShowIndexingProgress ? (
                    <div className="mt-3" aria-label={`Indexing progress: ${indexingProgressText}`}>
                      <div className="mb-2 flex items-center justify-between gap-4 font-mono text-[11px] text-[#aebcff]">
                        <span>{indexingProgressText}</span>
                        <span>{indexingProgressPercent}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#252936]" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-[#4c7dff] transition-[width] duration-300"
                          style={{ width: `${indexingProgressPercent}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}

              <section className="rounded-[9px] border border-[#272a33] bg-[#14151b] px-4 py-4">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#152348] text-[#4c7dff]">
                    <Grid2X2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-3">
                          <h2 className="text-[14px] font-semibold text-[#f0f2f7]">Verification Agent</h2>
                          <span className="rounded-full bg-[#1b1c24] px-3 py-1 font-mono text-[11px] text-[#747985]">
                            {checklistStartStage ? `Stage ${getChecklistStartStageIndex(checklistStartElapsedMs) + 1}/${CHECKLIST_START_STAGES.length}` : checklistRun ? formatChecklistRunProgress(checklistRun) : "No run yet"}
                          </span>
                        </div>
                        <p className="mt-4 max-w-[1040px] text-[13px] leading-[1.65] text-[#a3a6af]">
                          {checklistSummary}
                          {summaryFinding ? (
                            <>
                              {" "}
                              Open the priority finding{" "}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedItem(summaryFinding);
                                  setReviewerNote(summaryFinding.reviewerNote ?? "");
                                }}
                                className="rounded bg-[#16305c] px-1.5 py-0.5 text-[11px] text-[#9dbbff]"
                              >
                                {formatFindingNumber(summaryFinding.questionPosition)}
                              </button>
                              .
                            </>
                          ) : null}
                        </p>
                      </div>
                      {canStartNewChecklistRun ? (
                        <button
                          type="button"
                          disabled={!canRunChecklist}
                          onClick={() => void runChecklist()}
                          title={!canRunChecklist && checklistUnavailableReason ? checklistUnavailableReason : undefined}
                          className="dia-checklist-action mt-0.5 inline-flex h-8 shrink-0 items-center gap-2 rounded-[6px] border px-3 text-[12px] font-medium"
                        >
                          {isRunningChecklist ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                          {checklistActionLabel}
                        </button>
                      ) : null}
                    </div>
                    {shouldShowChecklistStartProgress ? <ChecklistStartProgress elapsedMs={checklistStartElapsedMs} /> : null}
                    {checklistRunError ? <p className="mt-3 text-[12px] text-[#ff7a86]">{checklistRunError}</p> : null}
                  </div>
                  <ChevronDown className="mt-1 h-4 w-4 text-[#81858f]" aria-hidden="true" />
                </div>
              </section>

              <div className="mt-4 flex flex-wrap gap-2">
                {[
                  { filter: "all" as const, label: "All" },
                  { filter: "FOUND" as const, label: "Found" },
                  { filter: "AT_RISK" as const, label: "At risk" },
                  { filter: "NEEDS_REVIEW" as const, label: "Review" },
                  { filter: "NOT_FOUND" as const, label: "Not found" }
                ].map((item) => (
                  <FilterButton
                    key={item.filter}
                    active={activeFilter === item.filter}
                    count={getFilterCount(checklistFindings, item.filter)}
                    filter={item.filter}
                    label={item.label}
                    onClick={() => {
                      setActiveFilter(item.filter);
                      setSelectedItem(null);
                    }}
                  />
                ))}
              </div>

              <section className="mt-3 min-h-[635px] overflow-hidden rounded-[9px] border border-[#272a33] bg-[#121318]" aria-label="Checklist verification results">
                <table className="w-full table-fixed border-collapse">
                  <colgroup>
                    <col className="w-[42px]" />
                    <col className="w-[29%]" />
                    <col />
                    <col className="w-[118px]" />
                    <col className="w-[120px]" />
                  </colgroup>
                  <thead>
                    <tr className="h-9 border-b border-[#262934] text-left font-mono text-[11px] uppercase tracking-[0.08em] text-[#686d78]">
                      <th className="px-4 font-medium">#</th>
                      <th className="px-4 font-medium">Checklist item</th>
                      <th className="px-4 font-medium">Finding</th>
                      <th className="px-4 font-medium">Status</th>
                      <th className="px-4 font-medium">Confidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shouldShowChecklistLoadingRows ? <ChecklistLoadingRows /> : filteredItems.map((item) => (
                      <tr
                        key={item.id}
                        className={`h-[60px] cursor-pointer border-b border-[#242733] transition last:border-b-0 hover:bg-[#171b25] ${
                          selectedId === item.id ? "bg-[#18233a]" : ""
                        }`}
                        onClick={() => {
                          setSelectedItem(item);
                          setReviewerNote(item.reviewerNote ?? "");
                        }}
                      >
                        <td className="px-4 align-middle font-mono text-[12px] text-[#686d78]">{formatFindingNumber(item.questionPosition)}</td>
                        <td className="px-4 align-middle">
                          <button type="button" className="block w-full text-left" aria-label={`Open ${item.questionLabel}`}>
                            <span className="block truncate text-[13px] font-semibold leading-5 text-[#f0f1f4]">{item.questionLabel}</span>
                            <span className="block truncate font-mono text-[11px] leading-4 text-[#727682]">{formatCitationLabel(item)}</span>
                          </button>
                        </td>
                        <td className="px-4 align-middle">
                          <p className={`truncate text-[12px] leading-5 ${item.status === "NOT_FOUND" ? "italic text-[#6e737d]" : "text-[#9da1aa]"}`}>
                            {item.answer}
                          </p>
                        </td>
                        <td className="px-4 align-middle">
                          <StatusPill status={item.status} />
                        </td>
                        <td className="px-4 align-middle">
                          <ConfidenceBar value={item.confidence} />
                        </td>
                      </tr>
                    ))}
                    {shouldShowChecklistEmptyState ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-24 text-center">
                          <div className="mx-auto flex max-w-[420px] flex-col items-center">
                            <span className="dia-empty-state-icon flex h-8 w-8 items-center justify-center rounded-[8px]">
                              {document.status === "PENDING" || document.status === "PROCESSING" ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Sparkles className="h-4 w-4" aria-hidden="true" />
                              )}
                            </span>
                            <p className="mt-4 text-[13px] font-medium text-[#c9ccd3]">
                              {shouldShowChecklistStartProgress ? "Checklist run is starting." : checklistRun ? "No findings match this filter." : "No checklist findings yet."}
                            </p>
                            <p className="mt-2 text-[12px] leading-5 text-[#858a95]">
                              {checklistStartStage
                                ? checklistStartStage.description
                                : checklistRun
                                ? "Change the filter to review the persisted checklist results."
                                : checklistUnavailableReason ?? "Use Run checklist in the Verification Agent panel to create cited findings."}
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </section>
              {checklistRun && hasMoreChecklistFindings ? (
                <div className="mt-3 flex justify-center">
                  <button
                    type="button"
                    disabled={isLoadingChecklistFindings}
                    onClick={() => void loadChecklistFindings({
                      runId: checklistRun.id,
                      cursor: checklistFindingsNextCursor,
                      append: true
                    })}
                    className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#2a2d36] bg-[#15161d] px-3 text-[12px] font-medium text-[#f0f1f5] hover:bg-[#1b1d25] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isLoadingChecklistFindings ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    Load more findings
                  </button>
                </div>
              ) : null}

              <section className="sr-only" aria-label="Grounded question panel">
                {askError ? <p>{askError}</p> : null}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void askQuestion();
                  }}
                >
                  <label htmlFor="document-question">Ask a question about this document</label>
                  <textarea
                    id="document-question"
                    value={question}
                    disabled={Boolean(chatUnavailableReason) || isAsking}
                    onChange={(event) => setQuestion(event.target.value)}
                  />
                  <button type="submit" aria-label={isAsking ? "Asking question" : "Send question"} disabled={Boolean(chatUnavailableReason) || isAsking || question.trim().length === 0}>
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
                {messages.map((message) => (
                  <article key={message.id}>
                    <p>{message.content}</p>
                    {message.citations.map((citation) => (
                      <p key={citation.id}>
                        {citation.quotedText} {citation.pageNumber ? `Page ${citation.pageNumber}` : "Page unknown"} {citation.section ? `· ${citation.section}` : ""}
                      </p>
                    ))}
                  </article>
                ))}
              </section>
            </div>

            {selectedItem ? (
              <aside aria-label="Finding details" className="flex min-h-0 flex-col border-l border-[#282b34] bg-[#f8f7f5]">
                <div className="flex h-[71px] shrink-0 items-center justify-between border-b border-[#282b34] px-[18px]">
                  <div>
                    <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#696e79]">Checklist item {formatFindingNumber(selectedItem.questionPosition)}</p>
                    <h2 className="mt-1 text-[14px] font-semibold leading-5 text-[#f1f2f5]">{selectedItem.questionLabel}</h2>
                  </div>
                  <button
                    type="button"
                    aria-label="Close finding details"
                    onClick={() => setSelectedItem(null)}
                    className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#8b909a] hover:bg-[#1c1e26] hover:text-[#f0f2f5]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-[18px] py-5">
                  <section>
                    <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#696e79]">Finding</p>
                    <div className="mt-3">
                      <StatusPill status={selectedItem.status} />
                    </div>
                    <p className="mt-5 text-[13px] leading-[1.7] text-[#f0f1f4]">{selectedItem.answer}</p>
                    {selectedItem.rationale ? <p className="mt-3 text-[12px] leading-5 text-[#9da1aa]">{selectedItem.rationale}</p> : null}
                  </section>

                  <section className="mt-6">
                    <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#696e79]">Cited evidence</p>
                    {isSelectedCitationLoading && !selectedCitationsLoaded ? (
                      <p className="mt-3 rounded-[5px] bg-[#181a20] px-4 py-3 text-[12px] leading-5 text-[#858a95]">
                        Loading cited evidence.
                      </p>
                    ) : citationError ? (
                      <p className="mt-3 rounded-[5px] bg-[#2a171a] px-4 py-3 text-[12px] leading-5 text-[#ff9ca6]">
                        {citationError}
                      </p>
                    ) : selectedCitations.length > 0 ? (
                      <div className="mt-3 space-y-4">
                        {selectedCitations.map((citation) => (
                          <div key={citation.id}>
                            <blockquote className="border-l-2 border-[#3f73ff] bg-[#181a20] px-4 py-3 text-[13px] italic leading-[1.6] text-[#aeb2bc]">
                              &quot;{citation.quotedText}&quot;
                            </blockquote>
                            <p className="mt-2 flex items-start gap-1.5 font-mono text-[11px] leading-4 text-[#747984]">
                              <FileText className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                              {formatCitationMeta(citation, document.fileName)}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-3 rounded-[5px] bg-[#181a20] px-4 py-3 text-[12px] leading-5 text-[#858a95]">
                        {selectedItem.executionStatus === "FAILED"
                          ? "No citation is trusted for this finding because this checklist item failed before a validated result could be produced."
                          : selectedItem.citationCount > 0
                            ? "Citation details are not available yet. Try selecting this finding again."
                            : "No citation is trusted for this finding because no quote resolved to an owned document chunk."}
                      </p>
                    )}
                    {selectedItem.qualityIssues.length > 0 || selectedItem.evidenceMissing ? (
                      <div className={`mt-4 rounded-[5px] px-3 py-3 text-[12px] leading-5 ${
                        selectedItem.status === "NEEDS_REVIEW" ? "bg-[#3a2918] text-[#ffd08a]" : "bg-[#3b1b20] text-[#ff9ca6]"
                      }`}
                      >
                        <div className="flex gap-2">
                          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <p>
                            {selectedItem.executionStatus === "FAILED"
                              ? "Execution failed. Retry the checklist or review this item manually."
                              : selectedItem.qualityIssues.length > 0 ? selectedItem.qualityIssues.join(", ") : "Evidence missing."}
                          </p>
                        </div>
                      </div>
                    ) : null}
                  </section>

                  <section className="mt-6 border-t border-[#2a2d36] pt-5">
                    <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#696e79]">Audit trail</p>
                    <ol className="mt-3 space-y-2 font-mono text-[11px] leading-4 text-[#6f747e]">
                      <li><span className="mr-6 text-[#a1a5ad]">{formatClockTime(checklistRun?.startedAt ?? null)}</span>Checklist run started</li>
                      <li><span className="mr-6 text-[#a1a5ad]">{formatClockTime(selectedItem.createdAt)}</span>Finding persisted with {selectedItem.verifiedCitationCount} verified citations</li>
                      <li><span className="mr-6 text-[#a1a5ad]">{formatClockTime(selectedItem.reviewedAt)}</span>{selectedItem.reviewerStatus === "PENDING" ? "Awaiting reviewer decision" : `Reviewer marked ${selectedItem.reviewerStatus.toLowerCase().replace("_", " ")}`}</li>
                    </ol>
                  </section>
                </div>

                <div className="shrink-0 border-t border-[#282b34] px-[18px] py-4">
                  <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.08em] text-[#696e79]">Reviewer decision</p>
                  <label className="mb-3 block">
                    <span className="sr-only">Reviewer note</span>
                    <textarea
                      value={reviewerNote}
                      onChange={(event) => setReviewerNote(event.target.value)}
                      placeholder="Add reviewer note"
                      className="h-16 w-full resize-none rounded-[6px] border border-[#2a2d36] bg-[#171920] px-3 py-2 text-[12px] leading-5 text-[#dfe2ea] outline-none placeholder:text-[#737783] focus:border-[#3e73ff] focus:ring-1 focus:ring-[#3e73ff]"
                    />
                  </label>
                  {reviewError ? <p className="mb-3 text-[12px] text-[#ff7a86]">{reviewError}</p> : null}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={updatingReviewStatus !== null}
                      onClick={() => void updateReviewerDecision("APPROVED")}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border text-[12px] ${
                        selectedItem.reviewerStatus === "APPROVED" ? "border-[#0d6d55] bg-[#06372e] text-[#11d39b]" : "border-[#2a2d36] bg-[#171920] text-[#b7bac3] hover:bg-[#1d2029]"
                      }`}
                    >
                      {updatingReviewStatus === "APPROVED" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={updatingReviewStatus !== null}
                      onClick={() => void updateReviewerDecision("NEEDS_REVIEW")}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border text-[12px] ${
                        selectedItem.reviewerStatus === "NEEDS_REVIEW" ? "border-[#80551e] bg-[#3a2711] text-[#f4af45]" : "border-[#2a2d36] bg-[#171920] text-[#b7bac3] hover:bg-[#1d2029]"
                      }`}
                    >
                      {updatingReviewStatus === "NEEDS_REVIEW" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />}
                      Review
                    </button>
                    <button
                      type="button"
                      disabled={updatingReviewStatus !== null}
                      onClick={() => void updateReviewerDecision("REJECTED")}
                      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border text-[12px] ${
                        selectedItem.reviewerStatus === "REJECTED" ? "border-[#7c2933] bg-[#3a171d] text-[#ff6574]" : "border-[#2a2d36] bg-[#171920] text-[#b7bac3] hover:bg-[#1d2029]"
                      }`}
                    >
                      {updatingReviewStatus === "REJECTED" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
                      Reject
                    </button>
                  </div>
                </div>
              </aside>
            ) : null}
          </div>
        </section>
      </div>

      <button
        type="button"
        disabled={isDeleting}
        onClick={() => void deleteCurrentDocument()}
        className="sr-only"
      >
        {isDeleting ? "Deleting" : "Delete document"}
      </button>
      <div className="sr-only" aria-live="polite">
        <span aria-label={`Status: ${documentStatus}`}>{documentStatus}</span>
        <Lock className="h-4 w-4" aria-hidden="true" />
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        Found {foundCount}, at risk {atRiskCount}, review {needsReviewCount}, not found {notFoundCount}.
      </div>
    </main>
  );
}
