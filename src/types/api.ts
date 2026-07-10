import type {
  ArtifactType,
  ChecklistFindingExecutionStatus,
  ChecklistFindingStatus,
  ChecklistReviewerStatus,
  ChecklistRiskLevel,
  ChecklistRunStatus,
  DocumentProcessingQueueOutboxStatus,
  DocumentProcessingStageStatus,
  DocumentProcessingStageType,
  DocumentStatus,
  DocumentType,
  ProjectChecklistRunDocumentStatus,
  WorkflowPhaseTimingStatus,
  WorkflowPhaseTimingType,
  WorkflowTraceEventStatus,
  WorkflowTraceEventType
} from "@prisma/client";

export type ApiErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "PROCESSING_FAILED"
  | "INTERNAL_ERROR";

export type ApiErrorResponse = {
  error: string;
  code: ApiErrorCode;
  details?: unknown;
};

export type ApiSuccessResponse<TData> = {
  data: TData;
};

export type QueueMode = "inngest" | "outbox" | "local-direct" | "failed";

export type QueueRuntimeMode = "production" | "non-production";

export type QueueFunctionTrigger =
  | {
      type: "event";
      name: string;
    }
  | {
      type: "cron";
      schedule: string;
    };

export type QueueRegisteredFunction = {
  id: string;
  trigger: QueueFunctionTrigger;
};

export type QueueFallbackBehavior = {
  operation:
    | "document.upload"
    | "document.retry"
    | "document.embedding-indexing"
    | "document.metadata-extraction"
    | "checklist.run"
    | "project-checklist.run";
  queueFailureBehavior: "fail" | "local-direct" | "durable-outbox";
};

export type QueueRecentFallback = {
  route: "document.retry";
  status: "running" | "completed" | "failed";
  reason: "inngest-send-failed";
  startedAt: string;
  completedAt: string | null;
};

export type QueueHealthResponse = {
  runtimeMode: QueueRuntimeMode;
  provider: "inngest";
  servePath: "/api/inngest";
  registeredFunctions: QueueRegisteredFunction[];
  directLocalFallbackEnabled: boolean;
  fallbackBehaviors: QueueFallbackBehavior[];
  recentFallback: QueueRecentFallback | null;
  status: "strict" | "fallback-enabled" | "fallback-observed";
  message: string;
};

export type QueueBacklogStatusBucket = {
  status: DocumentProcessingQueueOutboxStatus;
  count: number;
  oldestCreatedAt: string | null;
  oldestAgeMs: number | null;
};

export type ChecklistRunQueueBacklogSummary = {
  totalBacklogCount: number;
  queuedCount: number;
  runningCount: number;
  staleCount: number;
  claimableCount: number;
  failedCount: number;
  oldestQueuedAt: string | null;
  oldestQueuedAgeMs: number | null;
};

export type QueueBacklogResponse = {
  generatedAt: string;
  scope: "current-user";
  provider: "inngest";
  documentProcessingOutbox: {
    totalBacklogCount: number;
    pendingCount: number;
    claimableCount: number;
    runningCount: number;
    failedCount: number;
    deferredCount: number;
    oldestQueuedAt: string | null;
    oldestQueuedAgeMs: number | null;
    buckets: QueueBacklogStatusBucket[];
  };
  documentChecklistRuns: ChecklistRunQueueBacklogSummary;
  projectChecklistRuns: ChecklistRunQueueBacklogSummary;
  projectChecklistRunDocuments: ChecklistRunQueueBacklogSummary;
};

export type DocumentSummary = {
  id: string;
  fileName: string;
  displayName: string;
  description: string | null;
  project: ProjectReference | null;
  documentType: DocumentType;
  status: DocumentStatus;
  processingRunId: string | null;
  uploadDate: string;
  updatedAt: string;
  artifactCount: number;
  failureReason: string | null;
  processingState: DocumentProcessingState;
};

export type ProjectReference = {
  id: string;
  name: string;
  isImplicit?: boolean;
};

export type ProjectSummary = ProjectReference & {
  description: string | null;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ProjectOption = ProjectReference;

export type CreateProjectResponse = {
  project: ProjectSummary;
};

export type UpdateProjectResponse = {
  projectId: string;
  name: string;
  description: string | null;
  updatedAt: string;
};

export type ArchiveProjectResponse = {
  projectId: string;
  archived: true;
  archivedAt: string;
};

export type AddProjectDocumentResponse = {
  membershipId: string;
  projectId: string;
  documentId: string;
  added: true;
  createdAt: string;
};

export type RemoveProjectDocumentResponse = {
  membershipId: string;
  projectId: string;
  documentId: string;
  removed: true;
};

export type ExtractionDetails = {
  type: DocumentType;
  fields: unknown;
  confidence: number;
  updatedAt: string;
};

export type ArtifactSummary = {
  id: string;
  type: ArtifactType;
  currentVersionId: string | null;
};

export type DocumentIndexingProgress = {
  totalChunks: number;
  indexedChunks: number;
};

export type DocumentProcessingStageMetrics = {
  chunkCount?: number;
  indexedChunkCount?: number;
  pageCount?: number;
  provider?: string;
  durationMs?: number;
  queueWaitMs?: number;
  workerStartDelayMs?: number;
};

export type DocumentProcessingStageDetails = {
  stage: DocumentProcessingStageType;
  status: DocumentProcessingStageStatus;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  heartbeatAt: string | null;
  updatedAt: string;
  metrics: DocumentProcessingStageMetrics;
  failureReason: string | null;
};

export type DocumentProcessingProgress = {
  totalChunks: number;
  indexedChunks: number;
  pageCount: number | null;
  percent: number;
};

export type DocumentProcessingState = {
  currentStage: DocumentProcessingStageType;
  stageStatus: DocumentProcessingStageStatus;
  progress: DocumentProcessingProgress;
  retryable: boolean;
  stalled: boolean;
  message: string;
  stages: DocumentProcessingStageDetails[];
};

export type AgentCitation = {
  id: string;
  chunkId: string;
  citationIndex: number;
  quotedText: string;
  pageNumber: number | null;
  section: string | null;
  chunkPosition: number;
  relevanceScore: number | null;
};

export type AgentChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  citations: AgentCitation[];
};

export type ChecklistFindingCitation = {
  id: string;
  chunkId: string;
  citationIndex: number;
  quotedText: string;
  pageNumber: number | null;
  section: string | null;
  chunkPosition: number;
  relevanceScore: number | null;
  verified: boolean;
};

export type ProjectMatrixCellEvidence = {
  id: string;
  cellId: string;
  projectRunId: string;
  projectRunDocumentId: string;
  projectId: string;
  projectDocumentId: string;
  documentId: string;
  chunkId: string;
  citationIndex: number;
  quotedText: string;
  pageNumber: number | null;
  section: string | null;
  chunkPosition: number;
  chunkContentHash: string;
  relevanceScore: number | null;
  verified: boolean;
  createdAt: string;
};

export type ChecklistFindingDetails = {
  id: string;
  questionId: string;
  questionKey: string;
  questionLabel: string;
  questionPrompt: string;
  questionPosition: number;
  status: ChecklistFindingStatus;
  executionStatus: ChecklistFindingExecutionStatus;
  riskLevel: ChecklistRiskLevel;
  answer: string;
  rationale: string | null;
  confidence: number | null;
  citationQuoteVerified: boolean;
  evidenceMissing: boolean;
  qualityIssues: string[];
  reviewerStatus: ChecklistReviewerStatus;
  reviewerNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  citations: ChecklistFindingCitation[];
};

export type ChecklistFindingCitationPreview = Pick<
  ChecklistFindingCitation,
  "pageNumber" | "section" | "chunkPosition"
>;

export type ChecklistFindingListItem = Omit<ChecklistFindingDetails, "citations"> & {
  citationCount: number;
  verifiedCitationCount: number;
  primaryCitation: ChecklistFindingCitationPreview | null;
};

export type ChecklistFindingListResponse = {
  documentId: string;
  runId: string;
  findings: ChecklistFindingListItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type ProjectMatrixCellDetails = {
  id: string;
  projectRunId: string;
  projectRunDocumentId: string;
  projectId: string;
  projectDocumentId: string;
  documentId: string;
  sourceFindingId: string;
  questionId: string;
  questionKey: string;
  questionLabel: string;
  questionPrompt: string;
  questionPosition: number;
  status: ChecklistFindingStatus;
  executionStatus: ChecklistFindingExecutionStatus;
  riskLevel: ChecklistRiskLevel;
  answer: string;
  rationale: string | null;
  confidence: number | null;
  citationQuoteVerified: boolean;
  evidenceMissing: boolean;
  qualityIssues: string[];
  reviewerStatus: ChecklistReviewerStatus;
  reviewerNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  evidenceCount: number;
  verifiedEvidenceCount: number;
  evidence: ProjectMatrixCellEvidence[];
};

export type ProjectMatrixCellEvidenceResponse = {
  projectId: string;
  cellId: string;
  evidenceCount: number;
  verifiedEvidenceCount: number;
  evidence: ProjectMatrixCellEvidence[];
};

export type ProjectRunState = "pending" | "processing" | "complete" | "failed" | "partial";

export type ProjectMatrixQuestion = {
  id: string;
  key: string;
  label: string;
  prompt: string;
  position: number;
};

export type ProjectMatrixDocumentRow = {
  projectRunDocumentId: string | null;
  projectDocumentId: string | null;
  documentId: string;
  documentFileName: string;
  documentDisplayName: string;
  documentType: DocumentType;
  documentRunId: string | null;
  status: ProjectChecklistRunDocumentStatus | null;
  runState: ProjectRunState;
  failureReason: string | null;
  plannedCellCount: number;
  generatedCellCount: number;
  missingCellCount: number;
  cells: ProjectMatrixCellDetails[];
};

export type ProjectMatrixData = {
  projectId: string;
  run: ProjectChecklistRunDetails | null;
  runState: ProjectRunState;
  questions: ProjectMatrixQuestion[];
  rows: ProjectMatrixDocumentRow[];
  plannedCellCount: number;
  generatedCellCount: number;
  missingCellCount: number;
};

export type ChecklistRunDetails = {
  id: string;
  documentId: string;
  templateId: string;
  templateKey: string;
  templateName: string;
  templateVersion: number;
  status: ChecklistRunStatus;
  failureReason: string | null;
  totalQuestions: number;
  completedQuestions: number;
  verifiedFindingCount: number;
  missingEvidenceCount: number;
  citationSupportRate: number | null;
  averageConfidence: number | null;
  startedAt: string;
  completedAt: string | null;
  failedAt: string | null;
  createdAt: string;
  updatedAt: string;
  findings: ChecklistFindingDetails[];
};

export type ChecklistRunSummary = Omit<ChecklistRunDetails, "findings"> & {
  findingCount: number;
};

export type LatestChecklistRunSummaryResponse = {
  documentId: string;
  run: ChecklistRunSummary | null;
};

export type LatestChecklistRunWorkspaceResponse = LatestChecklistRunSummaryResponse & {
  findings: ChecklistFindingListResponse | null;
};

export type ChecklistFindingCitationsResponse = {
  documentId: string;
  findingId: string;
  citations: ChecklistFindingCitation[];
};

export type ProjectChecklistRunDocumentDetails = {
  id: string;
  projectRunId: string;
  projectId: string;
  documentId: string;
  fileName: string;
  displayName: string;
  projectDocumentId: string | null;
  documentRunId: string | null;
  status: ProjectChecklistRunDocumentStatus;
  runState: ProjectRunState;
  failureReason: string | null;
  totalQuestions: number;
  completedQuestions: number;
  verifiedFindingCount: number;
  missingEvidenceCount: number;
  citationSupportRate: number | null;
  averageConfidence: number | null;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProjectChecklistRunDetails = {
  id: string;
  projectId: string;
  templateId: string;
  templateKey: string;
  templateName: string;
  templateVersion: number;
  status: ChecklistRunStatus;
  runState: ProjectRunState;
  failureReason: string | null;
  totalDocuments: number;
  completedDocuments: number;
  failedDocuments: number;
  totalQuestions: number;
  completedQuestions: number;
  verifiedFindingCount: number;
  missingEvidenceCount: number;
  citationSupportRate: number | null;
  averageConfidence: number | null;
  startedAt: string;
  completedAt: string | null;
  failedAt: string | null;
  createdAt: string;
  updatedAt: string;
  documents: ProjectChecklistRunDocumentDetails[];
};

export type DocumentDetails = {
  id: string;
  fileName: string;
  displayName: string;
  description: string | null;
  project: ProjectReference | null;
  mimeType: string;
  sizeBytes: number;
  documentType: DocumentType;
  status: DocumentStatus;
  processingRunId: string | null;
  uploadDate: string;
  updatedAt: string;
  rawText: string | null;
  contentLoaded?: boolean;
  workspaceLoaded?: boolean;
  pageCount: number | null;
  failureReason: string | null;
  extraction: ExtractionDetails | null;
  artifacts: ArtifactSummary[];
  chunkCount: number;
  indexingProgress: DocumentIndexingProgress;
  processingState: DocumentProcessingState;
  recentMessages: AgentChatMessage[];
  checklistRun: ChecklistRunDetails | null;
};

export type DocumentWorkspaceStatus = Pick<
  DocumentDetails,
  | "id"
  | "fileName"
  | "displayName"
  | "description"
  | "project"
  | "mimeType"
  | "sizeBytes"
  | "documentType"
  | "status"
  | "processingRunId"
  | "uploadDate"
  | "updatedAt"
  | "contentLoaded"
  | "workspaceLoaded"
  | "pageCount"
  | "failureReason"
  | "extraction"
  | "artifacts"
  | "chunkCount"
  | "indexingProgress"
  | "processingState"
>;

export type UploadDocumentResponse = {
  documentId: string;
  status: DocumentStatus;
  processingRunId: string | null;
  queued: boolean;
  queueMode: Extract<QueueMode, "inngest" | "outbox" | "failed">;
  failureReason?: string | null;
};

export type UploadDocumentsBatchSuccess = {
  index: number;
  fileName: string;
  uploadRequestId: string | null;
  result: UploadDocumentResponse;
};

export type UploadDocumentsBatchFailure = {
  index: number;
  fileName: string;
  uploadRequestId: string | null;
  error: string;
  code: ApiErrorCode;
  status: number;
};

export type UploadDocumentsBatchResponse = {
  totalCount: number;
  successCount: number;
  failureCount: number;
  results: UploadDocumentsBatchSuccess[];
  failures: UploadDocumentsBatchFailure[];
};

export type UpdateDocumentResponse = {
  documentId: string;
  displayName: string;
  description: string | null;
  updatedAt: string;
};

export type ArchiveDocumentResponse = {
  documentId: string;
  archived: true;
  archivedAt: string;
};

export type QueueExtractionResponse = {
  documentId: string;
  queued: boolean;
  queueMode: Extract<QueueMode, "inngest" | "local-direct">;
};

export type DeleteDocumentResponse = {
  documentId: string;
  deleted: boolean;
};

export type AskDocumentQuestionResponse = {
  documentId: string;
  conversationId: string;
  userMessage: AgentChatMessage;
  assistantMessage: AgentChatMessage;
};

export type RunDocumentChecklistResponse = {
  documentId: string;
  queued: boolean;
  reused: boolean;
  run: ChecklistRunDetails;
};

export type RunProjectChecklistResponse = {
  projectId: string;
  queued: boolean;
  reused: boolean;
  run: ProjectChecklistRunDetails;
};

export type RunTimingWaterfallItem = {
  id: string;
  phaseType: WorkflowPhaseTimingType;
  phaseName: string;
  status: WorkflowPhaseTimingStatus;
  startedAt: string;
  completedAt: string | null;
  failedAt: string | null;
  projectRunDocumentId: string | null;
  durationMs: number | null;
  inputCount: number | null;
  outputCount: number | null;
  cacheCreationInputTokens: number | null;
  cacheReadInputTokens: number | null;
  estimatedCostUsd: number | null;
  retrievedChunkCount: number | null;
  citationCount: number | null;
  findingCount: number | null;
  documentCount: number | null;
  questionCount: number | null;
  provider: string | null;
  model: string | null;
  errorClass: string | null;
  errorCode: string | null;
};

export type RunTimingSummary<TStatus extends string = ChecklistRunStatus> = {
  runId: string;
  status: TStatus;
  startedAt: string;
  completedAt: string | null;
  failedAt: string | null;
  runElapsedMs: number;
  recordedDurationMs: number;
  phaseCount: number;
  runningPhaseCount: number;
  completedPhaseCount: number;
  failedPhaseCount: number;
  waterfall: RunTimingWaterfallItem[];
};

export type DocumentChecklistRunTimingResponse = RunTimingSummary & {
  documentId: string;
};

export type ProjectChecklistRunTimingResponse = RunTimingSummary & {
  projectId: string;
  totalDocuments: number;
  completedDocuments: number;
  failedDocuments: number;
};

export type DocumentProcessingRunTimingResponse = RunTimingSummary<DocumentStatus> & {
  documentId: string;
  processingRunId: string;
  currentProcessingRun: boolean;
};

export type ProjectChecklistRunListResponse = {
  projectId: string;
  runs: ProjectChecklistRunDetails[];
};

export type UpdateChecklistFindingReviewResponse = {
  documentId: string;
  finding: ChecklistFindingDetails;
};

export type ProjectMatrixResponse = {
  projectId: string;
  matrix: ProjectMatrixData;
};

export type UpdateProjectMatrixCellReviewResponse = {
  projectId: string;
  cell: ProjectMatrixCellDetails;
};

export type WorkflowTraceEventDetails = {
  id: string;
  projectId: string | null;
  projectRunId: string | null;
  projectRunDocumentId: string | null;
  projectDocumentId: string | null;
  documentId: string | null;
  documentRunId: string | null;
  sourceFindingId: string | null;
  projectMatrixCellId: string | null;
  questionId: string | null;
  eventType: WorkflowTraceEventType;
  status: WorkflowTraceEventStatus;
  sequence: number;
  title: string;
  summary: string;
  metadata: unknown;
  occurredAt: string;
  createdAt: string;
};

export type ProjectMatrixCellTraceResponse = {
  projectId: string;
  cellId: string;
  trace: WorkflowTraceEventDetails[];
};

export type ArtifactRequest = {
  documentId: string;
  type: ArtifactType;
};

export type ArtifactRefineRequest = {
  instruction: string;
};
