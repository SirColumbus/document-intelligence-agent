import type { Document } from "@prisma/client";
import { AppError } from "@/lib/api-error";
import { recordAuditEvent } from "@/lib/services/audit-service";
import {
  claimDocumentForProcessing,
  completeDocumentProcessingStage,
  failDocumentProcessingStage,
  getCurrentProcessingRunDocument,
  getDocumentMetadataExtractionRun,
  heartbeatDocumentProcessingStage,
  initializeDocumentProcessingStages,
  listRecoverableDocumentProcessingRuns,
  markProcessingRunExtracted,
  markProcessingRunFailed,
  saveDocumentMetadataExtraction,
  saveDocumentMetadataExtractionDocumentType,
  saveDocumentProcessingText,
  skipDocumentProcessingStage,
  startDocumentProcessingStage,
  type RecoverableDocumentProcessingRun
} from "@/lib/services/document-service";
import { detectDocumentTypeFromText, extractStructuredFieldsForDocumentType } from "@/lib/services/extraction-service";
import { extractRawText } from "@/lib/services/ocr-service";
import {
  continueDocumentMetadataExtraction,
  EMBEDDING_INDEXING_RECOVERY_SLICE_SIZE,
  continueDocumentEmbeddingIndexing,
  processDocument,
  recoverDocumentProcessingRuns
} from "@/lib/services/processing/document-processing-service";
import { enqueueDocumentEmbeddingIndexing } from "@/lib/services/processing/document-embedding-queue-service";
import { enqueueDocumentMetadataExtraction } from "@/lib/services/processing/document-metadata-extraction-queue-service";
import {
  prepareDocumentChunks,
  replaceDocumentChunks,
  type ChunkingTransactionClient
} from "@/lib/services/chunking-service";
import { getDocumentEmbeddingIndexingProgress, indexDocumentChunks } from "@/lib/services/rag-service";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { completeWorkflowPhaseTiming, failWorkflowPhaseTiming, startWorkflowPhaseTiming } from "@/lib/timing";

jest.mock("@/lib/services/audit-service", () => ({
  recordAuditEvent: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => {
  const actual = jest.requireActual<typeof import("@/lib/services/document-service")>("@/lib/services/document-service");

  return {
    ...actual,
    claimDocumentForProcessing: jest.fn(),
    completeDocumentProcessingStage: jest.fn(),
    failDocumentProcessingStage: jest.fn(),
    getCurrentProcessingRunDocument: jest.fn(),
    getDocumentMetadataExtractionRun: jest.fn(),
    heartbeatDocumentProcessingStage: jest.fn(),
    initializeDocumentProcessingStages: jest.fn(),
    listRecoverableDocumentProcessingRuns: jest.fn(),
    markProcessingRunExtracted: jest.fn(),
    markProcessingRunFailed: jest.fn(),
    saveDocumentMetadataExtraction: jest.fn(),
    saveDocumentMetadataExtractionDocumentType: jest.fn(),
    saveDocumentProcessingText: jest.fn(),
    skipDocumentProcessingStage: jest.fn(),
    startDocumentProcessingStage: jest.fn()
  };
});

jest.mock("@/lib/services/extraction-service", () => ({
  detectDocumentTypeFromText: jest.fn(),
  extractStructuredFieldsForDocumentType: jest.fn()
}));

jest.mock("@/lib/services/ocr-service", () => ({
  extractRawText: jest.fn()
}));

jest.mock("@/lib/services/rag-service", () => ({
  getDocumentEmbeddingIndexingProgress: jest.fn(),
  indexDocumentChunks: jest.fn()
}));

jest.mock("@/lib/services/chunking-service", () => ({
  prepareDocumentChunks: jest.fn(),
  replaceDocumentChunks: jest.fn()
}));

jest.mock("@/lib/services/processing/document-embedding-queue-service", () => ({
  DOCUMENT_EMBEDDING_QUEUE_FAILURE_REASON: "Document embedding indexing could not be queued. Please try again.",
  enqueueDocumentEmbeddingIndexing: jest.fn()
}));

jest.mock("@/lib/services/processing/document-metadata-extraction-queue-service", () => ({
  DOCUMENT_METADATA_EXTRACTION_QUEUE_FAILURE_REASON: "Optional metadata extraction could not be queued.",
  enqueueDocumentMetadataExtraction: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

jest.mock("@/lib/timing", () => ({
  completeWorkflowPhaseTiming: jest.fn(),
  failWorkflowPhaseTiming: jest.fn(),
  startWorkflowPhaseTiming: jest.fn()
}));

const recordAuditEventMock = recordAuditEvent as jest.MockedFunction<typeof recordAuditEvent>;
const claimDocumentForProcessingMock = claimDocumentForProcessing as jest.MockedFunction<typeof claimDocumentForProcessing>;
const completeDocumentProcessingStageMock = completeDocumentProcessingStage as jest.MockedFunction<typeof completeDocumentProcessingStage>;
const failDocumentProcessingStageMock = failDocumentProcessingStage as jest.MockedFunction<typeof failDocumentProcessingStage>;
const getCurrentProcessingRunDocumentMock = getCurrentProcessingRunDocument as jest.MockedFunction<typeof getCurrentProcessingRunDocument>;
const getDocumentMetadataExtractionRunMock = getDocumentMetadataExtractionRun as jest.MockedFunction<typeof getDocumentMetadataExtractionRun>;
const heartbeatDocumentProcessingStageMock = heartbeatDocumentProcessingStage as jest.MockedFunction<typeof heartbeatDocumentProcessingStage>;
const initializeDocumentProcessingStagesMock = initializeDocumentProcessingStages as jest.MockedFunction<typeof initializeDocumentProcessingStages>;
const listRecoverableDocumentProcessingRunsMock = listRecoverableDocumentProcessingRuns as jest.MockedFunction<typeof listRecoverableDocumentProcessingRuns>;
const markProcessingRunExtractedMock = markProcessingRunExtracted as jest.MockedFunction<typeof markProcessingRunExtracted>;
const markProcessingRunFailedMock = markProcessingRunFailed as jest.MockedFunction<typeof markProcessingRunFailed>;
const saveDocumentMetadataExtractionDocumentTypeMock = saveDocumentMetadataExtractionDocumentType as jest.MockedFunction<typeof saveDocumentMetadataExtractionDocumentType>;
const saveDocumentMetadataExtractionMock = saveDocumentMetadataExtraction as jest.MockedFunction<typeof saveDocumentMetadataExtraction>;
const saveDocumentProcessingTextMock = saveDocumentProcessingText as jest.MockedFunction<typeof saveDocumentProcessingText>;
const skipDocumentProcessingStageMock = skipDocumentProcessingStage as jest.MockedFunction<typeof skipDocumentProcessingStage>;
const startDocumentProcessingStageMock = startDocumentProcessingStage as jest.MockedFunction<typeof startDocumentProcessingStage>;
const detectDocumentTypeFromTextMock = detectDocumentTypeFromText as jest.MockedFunction<typeof detectDocumentTypeFromText>;
const extractStructuredFieldsForDocumentTypeMock = extractStructuredFieldsForDocumentType as jest.MockedFunction<typeof extractStructuredFieldsForDocumentType>;
const extractRawTextMock = extractRawText as jest.MockedFunction<typeof extractRawText>;
const prepareDocumentChunksMock = prepareDocumentChunks as jest.MockedFunction<typeof prepareDocumentChunks>;
const replaceDocumentChunksMock = replaceDocumentChunks as jest.MockedFunction<typeof replaceDocumentChunks>;
const getDocumentEmbeddingIndexingProgressMock = getDocumentEmbeddingIndexingProgress as jest.MockedFunction<typeof getDocumentEmbeddingIndexingProgress>;
const indexDocumentChunksMock = indexDocumentChunks as jest.MockedFunction<typeof indexDocumentChunks>;
const enqueueDocumentEmbeddingIndexingMock = enqueueDocumentEmbeddingIndexing as jest.MockedFunction<typeof enqueueDocumentEmbeddingIndexing>;
const enqueueDocumentMetadataExtractionMock = enqueueDocumentMetadataExtraction as jest.MockedFunction<typeof enqueueDocumentMetadataExtraction>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;
const completeWorkflowPhaseTimingMock = completeWorkflowPhaseTiming as jest.MockedFunction<typeof completeWorkflowPhaseTiming>;
const failWorkflowPhaseTimingMock = failWorkflowPhaseTiming as jest.MockedFunction<typeof failWorkflowPhaseTiming>;
const startWorkflowPhaseTimingMock = startWorkflowPhaseTiming as jest.MockedFunction<typeof startWorkflowPhaseTiming>;

function buildDocument(overrides: Partial<Document> = {}): Document {
  return {
    id: "doc_123",
    userId: "user_123",
    projectId: null,
    fileName: "contract.pdf",
    displayName: "contract.pdf",
    mimeType: "application/pdf",
    sizeBytes: 8,
    storagePath: "user_123/doc_123/contract.pdf",
    status: "PENDING",
    documentType: "UNKNOWN",
    description: null,
    rawText: null,
    pageCount: null,
    failureReason: null,
    processingRunId: null,
    uploadRequestId: null,
    uploadCompletedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-06-17T00:00:00.000Z"),
    updatedAt: new Date("2026-06-17T00:00:00.000Z"),
    ...overrides
  };
}

function buildRecoverableDocument(overrides: Partial<RecoverableDocumentProcessingRun> = {}): RecoverableDocumentProcessingRun {
  return {
    id: "doc_123",
    userId: "user_123",
    status: "PENDING",
    processingRunId: null,
    updatedAt: new Date("2026-06-17T00:00:00.000Z"),
    processingStages: [],
    ...overrides
  };
}

function buildProcessingStage(
  overrides: Partial<RecoverableDocumentProcessingRun["processingStages"][number]> = {}
): RecoverableDocumentProcessingRun["processingStages"][number] {
  return {
    processingRunId: "run_123",
    stage: "EMBEDDING_INDEXING",
    status: "RUNNING",
    metrics: null,
    failureReason: null,
    startedAt: new Date("2026-06-17T00:00:00.000Z"),
    completedAt: null,
    failedAt: null,
    heartbeatAt: new Date("2026-06-17T00:00:00.000Z"),
    updatedAt: new Date("2026-06-17T00:00:00.000Z"),
    ...overrides
  };
}

function buildIndexingResult(overrides: Partial<Awaited<ReturnType<typeof indexDocumentChunks>>> = {}): Awaited<ReturnType<typeof indexDocumentChunks>> {
  return {
    provider: "voyage",
    indexedChunkCount: 1,
    newlyIndexedChunkCount: 1,
    remainingUnembeddedChunkCount: 0,
    totalChunkCount: 1,
    sliceChunkCount: 1,
    ...overrides
  };
}

function buildProcessingClaim(
  overrides: Partial<NonNullable<Awaited<ReturnType<typeof claimDocumentForProcessing>>>> = {}
): NonNullable<Awaited<ReturnType<typeof claimDocumentForProcessing>>> {
  return {
    document: buildDocument({ status: "PROCESSING", processingRunId: "run_123" }),
    processingRunId: "run_123",
    previousStatus: "PENDING",
    previousFailureReason: null,
    queueStartedAt: new Date("2026-06-17T00:00:00.000Z"),
    workerClaimedAt: new Date("2026-06-17T00:00:05.000Z"),
    ...overrides
  };
}

beforeEach(() => {
  recordAuditEventMock.mockReset();
  claimDocumentForProcessingMock.mockReset();
  completeDocumentProcessingStageMock.mockReset();
  completeDocumentProcessingStageMock.mockResolvedValue(undefined);
  failDocumentProcessingStageMock.mockReset();
  failDocumentProcessingStageMock.mockResolvedValue(undefined);
  getCurrentProcessingRunDocumentMock.mockReset();
  getDocumentMetadataExtractionRunMock.mockReset();
  heartbeatDocumentProcessingStageMock.mockReset();
  heartbeatDocumentProcessingStageMock.mockResolvedValue(true);
  initializeDocumentProcessingStagesMock.mockReset();
  initializeDocumentProcessingStagesMock.mockResolvedValue(undefined);
  listRecoverableDocumentProcessingRunsMock.mockReset();
  markProcessingRunExtractedMock.mockReset();
  markProcessingRunFailedMock.mockReset();
  saveDocumentMetadataExtractionDocumentTypeMock.mockReset();
  saveDocumentMetadataExtractionDocumentTypeMock.mockResolvedValue(buildDocument({ status: "PROCESSING" }));
  saveDocumentMetadataExtractionMock.mockReset();
  saveDocumentProcessingTextMock.mockReset();
  skipDocumentProcessingStageMock.mockReset();
  skipDocumentProcessingStageMock.mockResolvedValue(undefined);
  startDocumentProcessingStageMock.mockReset();
  startDocumentProcessingStageMock.mockResolvedValue(undefined);
  detectDocumentTypeFromTextMock.mockReset();
  detectDocumentTypeFromTextMock.mockResolvedValue("CONTRACT");
  extractStructuredFieldsForDocumentTypeMock.mockReset();
  extractRawTextMock.mockReset();
  prepareDocumentChunksMock.mockReset();
  replaceDocumentChunksMock.mockReset();
  getDocumentEmbeddingIndexingProgressMock.mockReset();
  getDocumentEmbeddingIndexingProgressMock.mockResolvedValue({
    totalChunkCount: 0,
    unembeddedChunkCount: 0,
    indexedChunkCount: 0
  });
  indexDocumentChunksMock.mockReset();
  enqueueDocumentEmbeddingIndexingMock.mockReset();
  enqueueDocumentEmbeddingIndexingMock.mockResolvedValue({
    documentId: "doc_123",
    queued: true
  });
  enqueueDocumentMetadataExtractionMock.mockReset();
  enqueueDocumentMetadataExtractionMock.mockResolvedValue({
    documentId: "doc_123",
    queued: true
  });
  logServerErrorMock.mockReset();
  logServerInfoMock.mockReset();
  startWorkflowPhaseTimingMock.mockReset();
  startWorkflowPhaseTimingMock.mockResolvedValue({ id: "timing_123" } as Awaited<ReturnType<typeof startWorkflowPhaseTiming>>);
  completeWorkflowPhaseTimingMock.mockReset();
  completeWorkflowPhaseTimingMock.mockResolvedValue({} as Awaited<ReturnType<typeof completeWorkflowPhaseTiming>>);
  failWorkflowPhaseTimingMock.mockReset();
  failWorkflowPhaseTimingMock.mockResolvedValue({} as Awaited<ReturnType<typeof failWorkflowPhaseTiming>>);
});

describe("processDocument", () => {
  it("claims a processable document and records extraction start", async () => {
    const document = buildDocument();

    claimDocumentForProcessingMock.mockResolvedValue(buildProcessingClaim({
      document: buildDocument({ status: "PROCESSING", processingRunId: "run_123" }),
      processingRunId: "run_123",
      previousStatus: document.status
    }));
    extractRawTextMock.mockResolvedValue({
      rawText: "signed contract text",
      pageCount: 3,
      ocrProvider: "PDF_PARSE",
      confidence: 0.95
    });
    prepareDocumentChunksMock.mockReturnValue([
      { content: "chunk 1", pageNumber: 1, section: "Passage 1", position: 0 },
      { content: "chunk 2", pageNumber: 1, section: "Passage 2", position: 1 },
      { content: "chunk 3", pageNumber: 2, section: "Passage 3", position: 2 },
      { content: "chunk 4", pageNumber: 3, section: "Passage 4", position: 3 }
    ]);
    saveDocumentProcessingTextMock.mockResolvedValue(buildDocument({ status: "PROCESSING" }));
    const result = await processDocument({
      documentId: "doc_123",
      userId: "user_123"
    });

    expect(result).toEqual({
      documentId: "doc_123",
      status: "PROCESSING"
    });
    expect(claimDocumentForProcessingMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123"
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "EXTRACTION_STARTED",
      metadata: {
        previousStatus: "PENDING",
        processingRunId: "run_123"
      }
    });
    expect(extractRawTextMock).toHaveBeenCalledWith({
      storagePath: "user_123/doc_123/contract.pdf",
      mimeType: "application/pdf"
    });
    expect(prepareDocumentChunksMock).toHaveBeenCalledWith({
      rawText: "signed contract text",
      pageCount: 3
    });
    expect(extractRawTextMock.mock.invocationCallOrder[0]).toBeLessThan(prepareDocumentChunksMock.mock.invocationCallOrder[0] ?? 0);
    expect(saveDocumentProcessingTextMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      rawText: "signed contract text",
      pageCount: 3,
      expectedChunkCount: 4,
      replaceChunks: expect.any(Function)
    });
    expect(prepareDocumentChunksMock.mock.invocationCallOrder[0]).toBeLessThan(
      saveDocumentProcessingTextMock.mock.invocationCallOrder[0] ?? 0
    );
    const chunkingCompleteCallIndex = completeDocumentProcessingStageMock.mock.calls.findIndex((call) =>
      call[0].stage === "CHUNKING"
    );
    expect(chunkingCompleteCallIndex).toBeGreaterThanOrEqual(0);
    expect(saveDocumentProcessingTextMock.mock.invocationCallOrder[0]).toBeLessThan(
      completeDocumentProcessingStageMock.mock.invocationCallOrder[chunkingCompleteCallIndex] ?? 0
    );
    expect(replaceDocumentChunksMock).not.toHaveBeenCalled();

    const saveTextInput = saveDocumentProcessingTextMock.mock.calls[0]?.[0];
    if (!saveTextInput?.replaceChunks) {
      throw new Error("Expected processDocument to pass a guarded chunk replacement callback.");
    }

    const tx = {} as ChunkingTransactionClient;
    await saveTextInput.replaceChunks(tx);

    expect(replaceDocumentChunksMock).toHaveBeenCalledWith(tx, {
      documentId: "doc_123",
      chunks: [
        { content: "chunk 1", pageNumber: 1, section: "Passage 1", position: 0 },
        { content: "chunk 2", pageNumber: 1, section: "Passage 2", position: 1 },
        { content: "chunk 3", pageNumber: 2, section: "Passage 3", position: 2 },
        { content: "chunk 4", pageNumber: 3, section: "Passage 4", position: 3 }
      ]
    });
    expect(indexDocumentChunksMock).not.toHaveBeenCalled();
    expect(heartbeatDocumentProcessingStageMock).not.toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "EMBEDDING_INDEXING",
      metrics: expect.any(Object)
    });
    expect(initializeDocumentProcessingStagesMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123"
    });
    expect(startDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "TEXT_EXTRACTION"
    });
    expect(completeDocumentProcessingStageMock).not.toHaveBeenCalledWith(expect.objectContaining({
      stage: "EMBEDDING_INDEXING"
    }));
    expect(completeDocumentProcessingStageMock).not.toHaveBeenCalledWith(expect.objectContaining({
      stage: "METADATA_EXTRACTION"
    }));
    expect(detectDocumentTypeFromTextMock).not.toHaveBeenCalled();
    expect(extractStructuredFieldsForDocumentTypeMock).not.toHaveBeenCalled();
    expect(saveDocumentMetadataExtractionDocumentTypeMock).not.toHaveBeenCalled();
    expect(saveDocumentMetadataExtractionMock).not.toHaveBeenCalled();
    expect(enqueueDocumentEmbeddingIndexingMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(enqueueDocumentMetadataExtractionMock).not.toHaveBeenCalled();
    expect(markProcessingRunExtractedMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "EXTRACTION_COMPLETED"
    }));
  });

  it("resumes failed embedding indexing without replacing existing chunks", async () => {
    claimDocumentForProcessingMock.mockResolvedValue(buildProcessingClaim({
      document: buildDocument({ status: "PROCESSING", processingRunId: "run_retry" }),
      processingRunId: "run_retry",
      previousStatus: "FAILED",
      previousFailureReason: "Embedding indexing failed. Please retry document processing."
    }));
    getDocumentEmbeddingIndexingProgressMock.mockResolvedValue({
      totalChunkCount: 398,
      unembeddedChunkCount: 75,
      indexedChunkCount: 323
    });

    await expect(processDocument({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_retry"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "PROCESSING"
    });

    expect(getDocumentEmbeddingIndexingProgressMock).toHaveBeenCalledWith("doc_123");
    expect(extractRawTextMock).not.toHaveBeenCalled();
    expect(prepareDocumentChunksMock).not.toHaveBeenCalled();
    expect(saveDocumentProcessingTextMock).not.toHaveBeenCalled();
    expect(replaceDocumentChunksMock).not.toHaveBeenCalled();
    expect(skipDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_retry",
      stage: "TEXT_EXTRACTION"
    });
    expect(skipDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_retry",
      stage: "CHUNKING",
      metrics: {
        chunkCount: 398,
        indexedChunkCount: 323
      }
    });
    expect(enqueueDocumentEmbeddingIndexingMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_retry",
      indexingSliceSize: EMBEDDING_INDEXING_RECOVERY_SLICE_SIZE
    });
  });

  it("continues embedding indexing and marks the processing run extracted when all chunks are indexed", async () => {
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "PROCESSING",
      processingRunId: "run_123",
      documentType: "CONTRACT",
      pageCount: 3,
      extraction: { confidence: 0.9 }
    });
    indexDocumentChunksMock.mockResolvedValue(buildIndexingResult({
      indexedChunkCount: 4,
      newlyIndexedChunkCount: 4,
      totalChunkCount: 4,
      sliceChunkCount: 4
    }));
    markProcessingRunExtractedMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));

    const result = await continueDocumentEmbeddingIndexing({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });

    expect(result).toEqual({
      documentId: "doc_123",
      status: "EXTRACTED"
    });
    expect(getCurrentProcessingRunDocumentMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(indexDocumentChunksMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      onBatchIndexed: expect.any(Function)
    });
    const indexInput = indexDocumentChunksMock.mock.calls[0]?.[0];
    if (!indexInput?.onBatchIndexed) {
      throw new Error("Expected continueDocumentEmbeddingIndexing to pass a processing heartbeat callback.");
    }
    await indexInput.onBatchIndexed({
      provider: "voyage",
      batchIndexedCount: 4,
      indexedChunkCount: 4,
      newlyIndexedChunkCount: 4,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: 4
    });
    expect(heartbeatDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "EMBEDDING_INDEXING",
      metrics: {
        provider: "voyage",
        chunkCount: 4,
        indexedChunkCount: 4
      }
    });
    expect(completeDocumentProcessingStageMock).toHaveBeenCalledWith(expect.objectContaining({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "EMBEDDING_INDEXING",
      metrics: expect.objectContaining({
        provider: "voyage",
        chunkCount: 4,
        indexedChunkCount: 4,
        durationMs: expect.any(Number)
      })
    }));
    expect(markProcessingRunExtractedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123"
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "EXTRACTION_COMPLETED",
      metadata: {
        documentType: "CONTRACT",
        confidence: 0.9,
        pageCount: 3,
        chunkCount: 4,
        embeddedChunkCount: 4,
        structuredExtractionStatus: "COMPLETED"
      }
    });
    expect(enqueueDocumentMetadataExtractionMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(markProcessingRunExtractedMock.mock.invocationCallOrder[0]).toBeLessThan(
      enqueueDocumentMetadataExtractionMock.mock.invocationCallOrder[0] ?? 0
    );
  });

  it("marks the processing run failed when embedding indexing cannot be queued", async () => {
    claimDocumentForProcessingMock.mockResolvedValue(buildProcessingClaim({
      document: buildDocument({ status: "PROCESSING", processingRunId: "run_123" }),
      processingRunId: "run_123",
      previousStatus: "PENDING"
    }));
    extractRawTextMock.mockResolvedValue({
      rawText: "signed contract text",
      pageCount: 1,
      ocrProvider: "PDF_PARSE",
      confidence: 0.95
    });
    prepareDocumentChunksMock.mockReturnValue([
      { content: "signed contract text", pageNumber: 1, section: "Passage 1", position: 0 }
    ]);
    saveDocumentProcessingTextMock.mockResolvedValue(buildDocument({ status: "PROCESSING" }));
    enqueueDocumentEmbeddingIndexingMock.mockRejectedValue(new Error("Inngest unavailable"));
    markProcessingRunFailedMock.mockResolvedValue(buildDocument({ status: "FAILED" }));

    await expect(processDocument({
      documentId: "doc_123",
      userId: "user_123"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "FAILED"
    });

    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "EMBEDDING_INDEXING",
      failureReason: "Document embedding indexing could not be queued. Please try again.",
      metrics: {
        chunkCount: 1,
        indexedChunkCount: 0,
        durationMs: expect.any(Number)
      }
    });
    expect(markProcessingRunFailedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      failureReason: "Document embedding indexing could not be queued. Please try again."
    });
    expect(enqueueDocumentMetadataExtractionMock).not.toHaveBeenCalled();
  });

  it("keeps checklist-ready documents extracted when optional metadata extraction cannot be queued", async () => {
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "PROCESSING",
      processingRunId: "run_123",
      documentType: "UNKNOWN",
      pageCount: 1,
      extraction: null
    });
    indexDocumentChunksMock.mockResolvedValue(buildIndexingResult({
      indexedChunkCount: 1,
      newlyIndexedChunkCount: 1,
      totalChunkCount: 1,
      sliceChunkCount: 1
    }));
    markProcessingRunExtractedMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));
    enqueueDocumentMetadataExtractionMock.mockRejectedValue(new Error("Inngest unavailable"));

    await expect(continueDocumentEmbeddingIndexing({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "EXTRACTED"
    });

    expect(markProcessingRunExtractedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123"
    });
    expect(enqueueDocumentMetadataExtractionMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "METADATA_EXTRACTION",
      failureReason: "Optional metadata extraction could not be queued.",
      metrics: {
        chunkCount: 1,
        durationMs: expect.any(Number)
      }
    });
    expect(markProcessingRunFailedMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "EXTRACTION_FAILED"
    }));
  });

  it("continues failed embedding retries in bounded recovery slices until all chunks are indexed", async () => {
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "PROCESSING",
      processingRunId: "run_retry",
      documentType: "REPORT",
      pageCount: 118,
      extraction: null
    });
    indexDocumentChunksMock
      .mockResolvedValueOnce(buildIndexingResult({
        provider: "jina",
        indexedChunkCount: 355,
        newlyIndexedChunkCount: 32,
        remainingUnembeddedChunkCount: 43,
        totalChunkCount: 398,
        sliceChunkCount: 32
      }))
      .mockResolvedValueOnce(buildIndexingResult({
        provider: "jina",
        indexedChunkCount: 387,
        newlyIndexedChunkCount: 32,
        remainingUnembeddedChunkCount: 11,
        totalChunkCount: 398,
        sliceChunkCount: 32
      }))
      .mockResolvedValueOnce(buildIndexingResult({
        provider: "jina",
        indexedChunkCount: 398,
        newlyIndexedChunkCount: 11,
        remainingUnembeddedChunkCount: 0,
        totalChunkCount: 398,
        sliceChunkCount: 11
      }));
    markProcessingRunExtractedMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));

    await expect(continueDocumentEmbeddingIndexing({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_retry",
      indexingSliceSize: EMBEDDING_INDEXING_RECOVERY_SLICE_SIZE
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "EXTRACTED"
    });

    expect(indexDocumentChunksMock).toHaveBeenCalledTimes(3);
    for (const call of indexDocumentChunksMock.mock.calls) {
      expect(call[0]).toEqual({
        documentId: "doc_123",
        limit: EMBEDDING_INDEXING_RECOVERY_SLICE_SIZE,
        onBatchIndexed: expect.any(Function)
      });
    }
    expect(completeDocumentProcessingStageMock).toHaveBeenCalledWith(expect.objectContaining({
      documentId: "doc_123",
      processingRunId: "run_retry",
      stage: "EMBEDDING_INDEXING",
      metrics: expect.objectContaining({
        provider: "jina",
        chunkCount: 398,
        indexedChunkCount: 398,
        durationMs: expect.any(Number)
      })
    }));
    expect(markProcessingRunExtractedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_retry"
    });
  });

  it("marks the processing run failed when chunk embedding indexing fails", async () => {
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "PROCESSING",
      processingRunId: "run_123",
      documentType: "CONTRACT",
      pageCount: 1,
      extraction: { confidence: 0.9 }
    });
    indexDocumentChunksMock.mockRejectedValue(new AppError("Embedding generation failed.", "PROCESSING_FAILED", 502));
    markProcessingRunFailedMock.mockResolvedValue(buildDocument({ status: "FAILED" }));

    await expect(
      continueDocumentEmbeddingIndexing({
        documentId: "doc_123",
        userId: "user_123",
        processingRunId: "run_123"
      })
    ).resolves.toEqual({
      documentId: "doc_123",
      status: "FAILED"
    });

    expect(markProcessingRunExtractedMock).not.toHaveBeenCalled();
    expect(markProcessingRunFailedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      failureReason: "Embedding generation failed."
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "EXTRACTION_FAILED",
      metadata: {
        reason: "Embedding generation failed."
      }
    });
  });

  it("marks the processing run failed when chunk embedding indexing is incomplete", async () => {
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "PROCESSING",
      processingRunId: "run_123",
      documentType: "CONTRACT",
      pageCount: 2,
      extraction: { confidence: 0.9 }
    });
    indexDocumentChunksMock.mockResolvedValue(buildIndexingResult({
      indexedChunkCount: 1,
      remainingUnembeddedChunkCount: 1,
      totalChunkCount: 2
    }));
    markProcessingRunFailedMock.mockResolvedValue(buildDocument({ status: "FAILED" }));

    await expect(
      continueDocumentEmbeddingIndexing({
        documentId: "doc_123",
        userId: "user_123",
        processingRunId: "run_123"
      })
    ).resolves.toEqual({
      documentId: "doc_123",
      status: "FAILED"
    });

    expect(markProcessingRunFailedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      failureReason: "Embedding indexing failed. Please retry document processing."
    });
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Document processing stage failed.",
      expect.any(AppError),
      expect.objectContaining({
        documentId: "doc_123",
        stage: "EMBEDDING_INDEXING"
      })
    );
  });

  it("logs a generic stage error instead of an unexpected provider error message", async () => {
    const providerError = new Error("provider payload included raw contract text");
    claimDocumentForProcessingMock.mockResolvedValue(buildProcessingClaim({
      document: buildDocument({ status: "PROCESSING", processingRunId: "run_123" }),
      processingRunId: "run_123",
      previousStatus: "PENDING"
    }));
    extractRawTextMock.mockRejectedValue(providerError);
    markProcessingRunFailedMock.mockResolvedValue(buildDocument({ status: "FAILED" }));

    await expect(
      processDocument({
        documentId: "doc_123",
        userId: "user_123"
      })
    ).resolves.toEqual({
      documentId: "doc_123",
      status: "FAILED"
    });

    expect(markProcessingRunFailedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      failureReason: "Text extraction failed. Please retry document processing."
    });
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Document processing stage failed.",
      expect.objectContaining({
        message: "Text extraction failed. Please retry document processing."
      }),
      expect.objectContaining({
        documentId: "doc_123",
        stage: "TEXT_EXTRACTION"
      })
    );
    expect(logServerErrorMock).not.toHaveBeenCalledWith(
      "Document processing stage failed.",
      providerError,
      expect.any(Object)
    );
  });

  it("classifies chunk persistence transaction timeouts without leaking raw database errors", async () => {
    claimDocumentForProcessingMock.mockResolvedValue(buildProcessingClaim({
      document: buildDocument({ status: "PROCESSING", processingRunId: "run_123" }),
      processingRunId: "run_123",
      previousStatus: "PENDING"
    }));
    extractRawTextMock.mockResolvedValue({
      rawText: "large contract text",
      pageCount: 10,
      ocrProvider: "MAMMOTH",
      confidence: 0.95
    });
    prepareDocumentChunksMock.mockReturnValue(
      Array.from({ length: 129 }, (_, index) => ({
        content: `chunk ${index + 1}`,
        pageNumber: null,
        section: `Passage ${index + 1}`,
        position: index
      }))
    );
    saveDocumentProcessingTextMock.mockRejectedValue({
      code: "P2028"
    });
    markProcessingRunFailedMock.mockResolvedValue(buildDocument({ status: "FAILED" }));

    await expect(
      processDocument({
        documentId: "doc_123",
        userId: "user_123"
      })
    ).resolves.toEqual({
      documentId: "doc_123",
      status: "FAILED"
    });

    const failureReason = "Document chunking could not save generated passages before the database transaction timed out. Please retry document processing.";
    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "CHUNKING",
      failureReason,
      metrics: {
        durationMs: expect.any(Number)
      }
    });
    expect(markProcessingRunFailedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      failureReason
    });
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Document processing stage failed.",
      expect.objectContaining({
        message: failureReason
      }),
      expect.objectContaining({
        documentId: "doc_123",
        stage: "CHUNKING",
        failureCode: "P2028"
      })
    );
    expect(logServerErrorMock).not.toHaveBeenCalledWith(
      "Document processing stage failed.",
      expect.objectContaining({
        code: "P2028"
      }),
      expect.any(Object)
    );
  });

  it("runs optional metadata extraction after indexing and checklist readiness", async () => {
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "PROCESSING",
      processingRunId: "run_123",
      documentType: "UNKNOWN",
      pageCount: 3,
      extraction: null
    });
    indexDocumentChunksMock.mockResolvedValue(buildIndexingResult({
      indexedChunkCount: 4,
      newlyIndexedChunkCount: 4,
      totalChunkCount: 4,
      sliceChunkCount: 4
    }));
    markProcessingRunExtractedMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));

    await expect(continueDocumentEmbeddingIndexing({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "EXTRACTED"
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "EXTRACTION_COMPLETED",
      metadata: {
        documentType: "UNKNOWN",
        confidence: null,
        pageCount: 3,
        chunkCount: 4,
        embeddedChunkCount: 4,
        structuredExtractionStatus: "PENDING"
      }
    });

    const extractionFields = {
      parties: ["Acme"]
    };
    getDocumentMetadataExtractionRunMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "EXTRACTED",
      processingRunId: null,
      documentType: "UNKNOWN",
      rawText: "signed contract text"
    });
    extractStructuredFieldsForDocumentTypeMock.mockResolvedValue({
      documentType: "CONTRACT",
      fields: extractionFields,
      confidence: 0.9
    });
    saveDocumentMetadataExtractionDocumentTypeMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));
    saveDocumentMetadataExtractionMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));

    await expect(continueDocumentMetadataExtraction({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "EXTRACTED"
    });

    expect(detectDocumentTypeFromTextMock).toHaveBeenCalledWith({
      rawText: "signed contract text",
      documentTypeHint: "UNKNOWN",
      onTelemetry: expect.any(Function)
    });
    expect(saveDocumentMetadataExtractionDocumentTypeMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123",
      documentType: "CONTRACT"
    });
    expect(extractStructuredFieldsForDocumentTypeMock).toHaveBeenCalledWith({
      rawText: "signed contract text",
      documentType: "CONTRACT",
      documentTypeHint: "UNKNOWN",
      onTelemetry: expect.any(Function)
    });
    expect(saveDocumentMetadataExtractionMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123",
      documentType: "CONTRACT",
      extraction: {
        fields: extractionFields,
        confidence: 0.9
      }
    });
    expect(markProcessingRunExtractedMock.mock.invocationCallOrder[0]).toBeLessThan(
      startDocumentProcessingStageMock.mock.invocationCallOrder.find((_, index) =>
        startDocumentProcessingStageMock.mock.calls[index]?.[0].stage === "METADATA_EXTRACTION"
      ) ?? 0
    );
    expect(markProcessingRunFailedMock).not.toHaveBeenCalled();

    const classifierTelemetry = detectDocumentTypeFromTextMock.mock.calls[0]?.[0].onTelemetry;
    expect(classifierTelemetry).toEqual(expect.any(Function));

    completeWorkflowPhaseTimingMock.mockClear();
    await classifierTelemetry?.({
      provider: "glm",
      operation: "document_type_detection",
      model: "glm-4.7-flash",
      slotWaitMs: 5,
      cooldownWaitMs: 7,
      providerLatencyMs: 40,
      inputTokens: 120,
      outputTokens: 12,
      cacheCreationInputTokens: null,
      cacheReadInputTokens: 6,
      estimatedCostUsd: 0.00001,
      retryCount: 1,
      status: "completed",
      providerStatus: null
    });

    expect(completeWorkflowPhaseTimingMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: "document_type_detection:provider_slot_wait",
      durationMs: 12,
      provider: "glm",
      model: "glm-4.7-flash",
      dedupeKey: "document:doc_123:run:run_123:metadata:document_type_detection:1:provider_slot_wait"
    }));
    expect(completeWorkflowPhaseTimingMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: "document_type_detection:provider_latency",
      durationMs: 40,
      inputCount: 120,
      outputCount: 12,
      cacheReadInputTokens: 6,
      estimatedCostUsd: 0.00001,
      provider: "glm",
      model: "glm-4.7-flash",
      dedupeKey: "document:doc_123:run:run_123:metadata:document_type_detection:1:provider_latency"
    }));
    expect(completeWorkflowPhaseTimingMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: "document_type_detection:provider_retry_count",
      inputCount: 1,
      provider: "glm",
      model: "glm-4.7-flash",
      dedupeKey: "document:doc_123:run:run_123:metadata:document_type_detection:1:provider_retry_count"
    }));
  });

  it("records optional metadata operational failure without failing checklist-ready documents", async () => {
    getDocumentMetadataExtractionRunMock.mockResolvedValue({
      id: "doc_123",
      userId: "user_123",
      status: "EXTRACTED",
      processingRunId: null,
      documentType: "CONTRACT",
      rawText: "signed contract text"
    });
    extractStructuredFieldsForDocumentTypeMock.mockRejectedValue(new Error("provider unavailable"));
    saveDocumentMetadataExtractionDocumentTypeMock.mockResolvedValue(buildDocument({ status: "EXTRACTED" }));

    await expect(continueDocumentMetadataExtraction({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "EXTRACTED"
    });

    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "METADATA_EXTRACTION",
      failureReason: "Structured extraction failed. Please retry document processing.",
      metrics: {
        durationMs: expect.any(Number)
      }
    });
    expect(saveDocumentMetadataExtractionMock).not.toHaveBeenCalled();
    expect(markProcessingRunFailedMock).not.toHaveBeenCalled();
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Optional structured extraction failed.",
      expect.any(AppError),
      {
        documentId: "doc_123",
        processingRunId: "run_123"
      }
    );
  });

  it("skips duplicate metadata continuation events after the metadata stage is no longer recoverable", async () => {
    getDocumentMetadataExtractionRunMock.mockResolvedValue(null);

    await expect(continueDocumentMetadataExtraction({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    })).resolves.toEqual({
      documentId: "doc_123",
      status: "SKIPPED"
    });

    expect(detectDocumentTypeFromTextMock).not.toHaveBeenCalled();
    expect(extractStructuredFieldsForDocumentTypeMock).not.toHaveBeenCalled();
    expect(saveDocumentMetadataExtractionDocumentTypeMock).not.toHaveBeenCalled();
    expect(saveDocumentMetadataExtractionMock).not.toHaveBeenCalled();
    expect(markProcessingRunFailedMock).not.toHaveBeenCalled();
  });

  it("skips documents that are not allowed to start processing", async () => {
    claimDocumentForProcessingMock.mockResolvedValue(null);

    const result = await processDocument({
      documentId: "doc_123",
      userId: "user_123"
    });

    expect(result).toEqual({
      documentId: "doc_123",
      status: "SKIPPED"
    });
    expect(markProcessingRunFailedMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
    expect(extractRawTextMock).not.toHaveBeenCalled();
  });

  it("does not mutate status when the event user does not own the document", async () => {
    claimDocumentForProcessingMock.mockResolvedValue(null);

    const result = await processDocument({
      documentId: "doc_123",
      userId: "user_456"
    });

    expect(result).toEqual({
      documentId: "doc_123",
      status: "SKIPPED"
    });
    expect(markProcessingRunFailedMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
    expect(logServerErrorMock).not.toHaveBeenCalled();
  });

  it("does not mark a stale processing run failed", async () => {
    claimDocumentForProcessingMock.mockResolvedValue(buildProcessingClaim({
      document: buildDocument({ status: "PROCESSING", processingRunId: "run_123" }),
      processingRunId: "run_123",
      previousStatus: "PENDING"
    }));
    extractRawTextMock.mockRejectedValue(new AppError("OCR failed.", "PROCESSING_FAILED", 500));
    markProcessingRunFailedMock.mockResolvedValue(null);

    const result = await processDocument({
      documentId: "doc_123",
      userId: "user_123"
    });

    expect(result).toEqual({
      documentId: "doc_123",
      status: "SKIPPED"
    });
    expect(markProcessingRunFailedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      failureReason: "OCR failed."
    });
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(
      expect.objectContaining({
        action: "EXTRACTION_FAILED"
      })
    );
  });
});

describe("recoverDocumentProcessingRuns", () => {
  it("reprocesses recoverable pending or stale documents through the guarded processing claim", async () => {
    listRecoverableDocumentProcessingRunsMock.mockResolvedValue([
      buildRecoverableDocument({
        id: "doc_recoverable",
        userId: "user_recoverable"
      })
    ]);
    claimDocumentForProcessingMock.mockResolvedValue(null);

    await expect(recoverDocumentProcessingRuns()).resolves.toEqual({
      scanned: 1,
      processed: 1,
      processing: 0,
      extracted: 0,
      failed: 0,
      skipped: 1,
      deferred: 0
    });
    expect(listRecoverableDocumentProcessingRunsMock).toHaveBeenCalledWith(10);
    expect(claimDocumentForProcessingMock).toHaveBeenCalledWith({
      documentId: "doc_recoverable",
      userId: "user_recoverable"
    });
  });

  it("resumes stale embedding indexing without rerunning text extraction", async () => {
    listRecoverableDocumentProcessingRunsMock.mockResolvedValue([
      buildRecoverableDocument({
        id: "doc_recoverable",
        userId: "user_recoverable",
        status: "PROCESSING",
        processingRunId: "run_recoverable",
        processingStages: [
          buildProcessingStage({
            processingRunId: "run_recoverable",
            stage: "TEXT_EXTRACTION",
            status: "COMPLETED"
          }),
          buildProcessingStage({
            processingRunId: "run_recoverable",
            stage: "CHUNKING",
            status: "COMPLETED"
          }),
          buildProcessingStage({
            processingRunId: "run_recoverable",
            stage: "EMBEDDING_INDEXING",
            status: "RUNNING"
          })
        ]
      })
    ]);
    getCurrentProcessingRunDocumentMock.mockResolvedValue({
      id: "doc_recoverable",
      userId: "user_recoverable",
      status: "PROCESSING",
      processingRunId: "run_recoverable",
      documentType: "CONTRACT",
      pageCount: 3,
      extraction: null
    });
    indexDocumentChunksMock.mockResolvedValue(buildIndexingResult({
      indexedChunkCount: 2,
      newlyIndexedChunkCount: 1,
      totalChunkCount: 2,
      sliceChunkCount: 1
    }));
    markProcessingRunExtractedMock.mockResolvedValue(buildDocument({
      id: "doc_recoverable",
      userId: "user_recoverable",
      status: "EXTRACTED"
    }));

    await expect(recoverDocumentProcessingRuns()).resolves.toEqual({
      scanned: 1,
      processed: 1,
      processing: 0,
      extracted: 1,
      failed: 0,
      skipped: 0,
      deferred: 0
    });
    expect(claimDocumentForProcessingMock).not.toHaveBeenCalled();
    expect(extractRawTextMock).not.toHaveBeenCalled();
    expect(indexDocumentChunksMock).toHaveBeenCalledWith({
      documentId: "doc_recoverable",
      onBatchIndexed: expect.any(Function)
    });
  });

  it("resumes stale optional metadata extraction without rerunning text extraction or indexing", async () => {
    listRecoverableDocumentProcessingRunsMock.mockResolvedValue([
      buildRecoverableDocument({
        id: "doc_recoverable",
        userId: "user_recoverable",
        status: "EXTRACTED",
        processingRunId: null,
        processingStages: [
          buildProcessingStage({
            processingRunId: "run_recoverable",
            stage: "READY_FOR_CHECKLIST",
            status: "COMPLETED"
          }),
          buildProcessingStage({
            processingRunId: "run_recoverable",
            stage: "METADATA_EXTRACTION",
            status: "RUNNING"
          })
        ]
      })
    ]);
    getDocumentMetadataExtractionRunMock.mockResolvedValue({
      id: "doc_recoverable",
      userId: "user_recoverable",
      status: "EXTRACTED",
      processingRunId: null,
      documentType: "UNKNOWN",
      rawText: "recoverable contract text"
    });
    extractStructuredFieldsForDocumentTypeMock.mockResolvedValue({
      documentType: "CONTRACT",
      fields: { parties: ["Acme"] },
      confidence: 0.82
    });
    saveDocumentMetadataExtractionDocumentTypeMock.mockResolvedValue(buildDocument({
      id: "doc_recoverable",
      userId: "user_recoverable",
      status: "EXTRACTED"
    }));
    saveDocumentMetadataExtractionMock.mockResolvedValue(buildDocument({
      id: "doc_recoverable",
      userId: "user_recoverable",
      status: "EXTRACTED"
    }));

    await expect(recoverDocumentProcessingRuns()).resolves.toEqual({
      scanned: 1,
      processed: 1,
      processing: 0,
      extracted: 1,
      failed: 0,
      skipped: 0,
      deferred: 0
    });
    expect(claimDocumentForProcessingMock).not.toHaveBeenCalled();
    expect(extractRawTextMock).not.toHaveBeenCalled();
    expect(indexDocumentChunksMock).not.toHaveBeenCalled();
    expect(getDocumentMetadataExtractionRunMock).toHaveBeenCalledWith({
      documentId: "doc_recoverable",
      userId: "user_recoverable",
      processingRunId: "run_recoverable"
    });
    expect(saveDocumentMetadataExtractionMock).toHaveBeenCalledWith({
      documentId: "doc_recoverable",
      userId: "user_recoverable",
      processingRunId: "run_recoverable",
      documentType: "CONTRACT",
      extraction: {
        fields: { parties: ["Acme"] },
        confidence: 0.82
      }
    });
  });

  it("backs off recovery scans when the database is busy", async () => {
    const busyDatabaseError = Object.assign(new Error("Timed out fetching a new connection"), {
      code: "P2024"
    });
    listRecoverableDocumentProcessingRunsMock.mockRejectedValue(busyDatabaseError);

    await expect(recoverDocumentProcessingRuns()).resolves.toEqual({
      scanned: 0,
      processed: 0,
      processing: 0,
      extracted: 0,
      failed: 0,
      skipped: 0,
      deferred: 0
    });
    expect(logServerInfoMock).toHaveBeenCalledWith("Document processing recovery deferred because the database is busy.", {
      phase: "scan",
      failureCode: "P2024"
    });
    expect(claimDocumentForProcessingMock).not.toHaveBeenCalled();
  });

  it("backs off remaining recovery candidates when processing hits database pressure", async () => {
    const busyDatabaseError = Object.assign(new Error("Timed out fetching a new connection"), {
      code: "P2024"
    });
    listRecoverableDocumentProcessingRunsMock.mockResolvedValue([
      buildRecoverableDocument({
        id: "doc_busy",
        userId: "user_123"
      }),
      buildRecoverableDocument({
        id: "doc_later",
        userId: "user_123"
      })
    ]);
    claimDocumentForProcessingMock.mockRejectedValue(busyDatabaseError);

    await expect(recoverDocumentProcessingRuns()).resolves.toEqual({
      scanned: 2,
      processed: 0,
      processing: 0,
      extracted: 0,
      failed: 0,
      skipped: 0,
      deferred: 2
    });
    expect(logServerInfoMock).toHaveBeenCalledWith("Document processing recovery backed off because the database is busy.", {
      documentId: "doc_busy",
      phase: "process",
      deferredCount: 2,
      failureCode: "P2024"
    });
    expect(claimDocumentForProcessingMock).toHaveBeenCalledTimes(1);
  });
});
