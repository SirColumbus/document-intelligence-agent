import { AppError } from "@/lib/api-error";
import type { DocumentProcessingStageType, DocumentType } from "@prisma/client";
import { recordAuditEvent } from "@/lib/services/audit-service";
import {
  claimDocumentForProcessing,
  completeDocumentProcessingPhaseTiming,
  completeDocumentProcessingStage,
  getDocumentMetadataExtractionRun,
  getCurrentProcessingRunDocument,
  DOCUMENT_PROCESSING_RECOVERY_DEFAULT_BATCH_SIZE,
  failDocumentProcessingStage,
  failDocumentProcessingPhaseTiming,
  heartbeatDocumentProcessingStage,
  initializeDocumentProcessingStages,
  listRecoverableDocumentProcessingRuns,
  markProcessingRunExtracted,
  markProcessingRunFailed,
  saveDocumentMetadataExtraction,
  saveDocumentMetadataExtractionDocumentType,
  saveDocumentProcessingText,
  skipDocumentProcessingStage,
  startDocumentProcessingPhaseTiming,
  startDocumentProcessingStage
} from "@/lib/services/document-service";
import { extractRawText } from "@/lib/services/ocr-service";
import { detectDocumentTypeFromText, extractStructuredFieldsForDocumentType } from "@/lib/services/extraction-service";
import { prepareDocumentChunks, replaceDocumentChunks } from "@/lib/services/chunking-service";
import {
  getDocumentEmbeddingIndexingProgress,
  indexDocumentChunks,
  type IndexDocumentChunksResult
} from "@/lib/services/rag-service";
import {
  DOCUMENT_EMBEDDING_QUEUE_FAILURE_REASON,
  enqueueDocumentEmbeddingIndexing
} from "@/lib/services/processing/document-embedding-queue-service";
import {
  DOCUMENT_METADATA_EXTRACTION_QUEUE_FAILURE_REASON,
  enqueueDocumentMetadataExtraction
} from "@/lib/services/processing/document-metadata-extraction-queue-service";
import { isTransientDatabaseError } from "@/lib/server/database-errors";
import { logServerError, logServerInfo, type LogContext } from "@/lib/server/logger";
import { completeWorkflowPhaseTiming, failWorkflowPhaseTiming } from "@/lib/timing";
import type { AnthropicModelCallTelemetry, AnthropicModelOperation } from "@/lib/services/model-call-service";

export type ProcessDocumentInput = {
  documentId: string;
  userId: string;
  processingRunId?: string;
};

export type ProcessDocumentResult = {
  documentId: string;
  status: "EXTRACTED" | "FAILED" | "PROCESSING" | "SKIPPED";
};

export type ContinueDocumentEmbeddingIndexingInput = {
  documentId: string;
  userId: string;
  processingRunId: string;
  indexingSliceSize?: number;
};

export type ContinueDocumentEmbeddingIndexingResult = {
  documentId: string;
  status: "EXTRACTED" | "FAILED" | "SKIPPED";
};

export type ContinueDocumentMetadataExtractionInput = {
  documentId: string;
  userId: string;
  processingRunId: string;
};

export type ContinueDocumentMetadataExtractionResult = {
  documentId: string;
  status: "EXTRACTED" | "PROCESSING" | "SKIPPED";
};

export type RecoverDocumentProcessingRunsResult = {
  scanned: number;
  processed: number;
  processing: number;
  extracted: number;
  failed: number;
  skipped: number;
  deferred: number;
};

type ProcessingStage = Exclude<DocumentProcessingStageType, "QUEUED">;

type ProcessingStageConfig = {
  label: string;
  timeoutMs: number;
};

const PROCESSING_STAGE_CONFIG = {
  TEXT_EXTRACTION: {
    label: "Text extraction",
    timeoutMs: 120_000
  },
  CHUNKING: {
    label: "Document chunking",
    timeoutMs: 30_000
  },
  METADATA_EXTRACTION: {
    label: "Structured extraction",
    timeoutMs: 60_000
  },
  EMBEDDING_INDEXING: {
    label: "Embedding indexing",
    timeoutMs: 600_000
  },
  READY_FOR_CHECKLIST: {
    label: "Processing completion",
    timeoutMs: 30_000
  }
} as const satisfies Record<ProcessingStage, ProcessingStageConfig>;

const RECOVERY_STAGE_ORDER = [
  "QUEUED",
  "TEXT_EXTRACTION",
  "CHUNKING",
  "EMBEDDING_INDEXING",
  "READY_FOR_CHECKLIST",
  "METADATA_EXTRACTION"
] as const satisfies readonly DocumentProcessingStageType[];

export const EMBEDDING_INDEXING_RECOVERY_SLICE_SIZE = 32;
const EMBEDDING_INDEXING_RECOVERY_MAX_SLICES = 100;

type RecoverableDocumentStage = {
  processingRunId: string;
  stage: DocumentProcessingStageType;
};

type ProcessingStageMetrics = NonNullable<Parameters<typeof completeDocumentProcessingStage>[0]["metrics"]>;
type RecoverableEmbeddingIndexingProgress = {
  indexedChunkCount: number;
  remainingUnembeddedChunkCount: number;
  totalChunkCount: number;
};

function getFailureReason(error: unknown): string {
  if (error instanceof AppError && error.message.trim().length > 0) {
    return error.message;
  }

  return "Document processing failed. Please try again.";
}

function recoveryStageOrder(stage: DocumentProcessingStageType): number {
  return RECOVERY_STAGE_ORDER.indexOf(stage);
}

function isIncompleteRecoveryStageStatus(status: string): boolean {
  return status !== "COMPLETED" && status !== "SKIPPED";
}

function getLatestReadyProcessingRunId(
  document: Pick<Awaited<ReturnType<typeof listRecoverableDocumentProcessingRuns>>[number], "processingStages">
): string | null {
  return document.processingStages
    .filter((stage) => stage.stage === "READY_FOR_CHECKLIST" && stage.status === "COMPLETED")
    .sort((first, second) => second.updatedAt.getTime() - first.updatedAt.getTime())[0]?.processingRunId ?? null;
}

function getRecoverableDocumentStage(
  document: Pick<Awaited<ReturnType<typeof listRecoverableDocumentProcessingRuns>>[number], "processingRunId" | "processingStages" | "status">
): RecoverableDocumentStage | null {
  const recoveryProcessingRunId = document.status === "EXTRACTED"
    ? getLatestReadyProcessingRunId(document)
    : document.processingRunId;

  if (!recoveryProcessingRunId) {
    return null;
  }

  const processingRunStages = document.processingStages.filter((stage) => stage.processingRunId === recoveryProcessingRunId);
  const runningStage = processingRunStages.find((stage) => stage.status === "RUNNING");
  if (runningStage) {
    return {
      processingRunId: runningStage.processingRunId,
      stage: runningStage.stage
    };
  }

  const incompleteStage = [...processingRunStages]
    .sort((first, second) => recoveryStageOrder(first.stage) - recoveryStageOrder(second.stage))
    .find((stage) => isIncompleteRecoveryStageStatus(stage.status));

  return incompleteStage
    ? {
        processingRunId: incompleteStage.processingRunId,
        stage: incompleteStage.stage
      }
    : null;
}

function createStageTimeoutError(stage: ProcessingStage): AppError {
  const config = PROCESSING_STAGE_CONFIG[stage];
  return new AppError(`${config.label} timed out. Please retry document processing.`, "PROCESSING_FAILED", 504, {
    stage
  });
}

function getSafeProviderErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : null;
}

function getSafeDatabaseErrorCode(error: unknown): string | null {
  return getSafeProviderErrorCode(error);
}

function createStageFailureError(stage: ProcessingStage, error: unknown): AppError {
  const config = PROCESSING_STAGE_CONFIG[stage];

  if (stage === "CHUNKING" && getSafeProviderErrorCode(error) === "P2028") {
    return new AppError("Document chunking could not save generated passages before the database transaction timed out. Please retry document processing.", "PROCESSING_FAILED", 500, {
      stage,
      failureCode: "P2028"
    });
  }

  return new AppError(`${config.label} failed. Please retry document processing.`, "PROCESSING_FAILED", 500, {
    stage
  });
}

function isEmbeddingIndexingFailureReason(failureReason: string | null): boolean {
  return typeof failureReason === "string" && /embedding/i.test(failureReason);
}

async function getRecoverableEmbeddingIndexingProgress(input: {
  documentId: string;
  previousStatus: string;
  previousFailureReason: string | null;
}): Promise<RecoverableEmbeddingIndexingProgress | null> {
  if (input.previousStatus !== "FAILED" || !isEmbeddingIndexingFailureReason(input.previousFailureReason)) {
    return null;
  }

  const progress = await getDocumentEmbeddingIndexingProgress(input.documentId);
  if (progress.totalChunkCount === 0 || progress.unembeddedChunkCount === 0) {
    return null;
  }

  return {
    indexedChunkCount: progress.indexedChunkCount,
    remainingUnembeddedChunkCount: progress.unembeddedChunkCount,
    totalChunkCount: progress.totalChunkCount
  };
}

async function skipPreservedExtractionStages(input: {
  documentId: string;
  processingRunId: string;
  progress: RecoverableEmbeddingIndexingProgress;
}): Promise<void> {
  await skipDocumentProcessingStage({
    documentId: input.documentId,
    processingRunId: input.processingRunId,
    stage: "TEXT_EXTRACTION"
  });
  await skipDocumentProcessingStage({
    documentId: input.documentId,
    processingRunId: input.processingRunId,
    stage: "CHUNKING",
    metrics: {
      chunkCount: input.progress.totalChunkCount,
      indexedChunkCount: input.progress.indexedChunkCount
    }
  });
}

async function indexDocumentChunksForProcessing(input: {
  documentId: string;
  indexingSliceSize?: number;
  onBatchIndexed: NonNullable<Parameters<typeof indexDocumentChunks>[0]["onBatchIndexed"]>;
}): Promise<IndexDocumentChunksResult> {
  if (input.indexingSliceSize === undefined) {
    return indexDocumentChunks({
      documentId: input.documentId,
      onBatchIndexed: input.onBatchIndexed
    });
  }

  let combinedResult: IndexDocumentChunksResult | null = null;
  let totalNewlyIndexedChunkCount = 0;

  for (let iteration = 0; iteration < EMBEDDING_INDEXING_RECOVERY_MAX_SLICES; iteration += 1) {
    const result = await indexDocumentChunks({
      documentId: input.documentId,
      limit: input.indexingSliceSize,
      onBatchIndexed: input.onBatchIndexed
    });
    totalNewlyIndexedChunkCount += result.newlyIndexedChunkCount;
    combinedResult = {
      ...result,
      newlyIndexedChunkCount: totalNewlyIndexedChunkCount
    };

    if (result.remainingUnembeddedChunkCount === 0 || result.sliceChunkCount === 0) {
      return combinedResult;
    }

    if (result.newlyIndexedChunkCount === 0) {
      throw new AppError("Embedding indexing made no progress. Please retry document processing.", "PROCESSING_FAILED", 502);
    }
  }

  throw new AppError("Embedding indexing did not finish before the recovery limit. Please retry document processing.", "PROCESSING_FAILED", 502);
}

function stageFailureLogContext(error: unknown): LogContext {
  const failureCode = getSafeProviderErrorCode(error);
  return failureCode ? { failureCode } : {};
}

function getWorkerStartDelayMs(queueStartedAt: Date | null, workerClaimedAt: Date): number | undefined {
  if (!queueStartedAt) {
    return undefined;
  }

  return Math.max(workerClaimedAt.getTime() - queueStartedAt.getTime(), 0);
}

function documentProcessingPhaseTimingDedupeKey(input: {
  documentId: string;
  processingRunId: string;
  stage: DocumentProcessingStageType;
}): string {
  return ["document-processing", input.documentId, input.processingRunId, input.stage].join(":");
}

function documentProcessingPhaseTimingLogContext(input: {
  documentId: string;
  processingRunId: string;
  stage: DocumentProcessingStageType;
}): LogContext {
  return {
    documentId: input.documentId,
    processingRunId: input.processingRunId,
    stage: input.stage
  };
}

function toDocumentProcessingPhaseTelemetry(metrics: ProcessingStageMetrics | undefined): {
  durationMs?: number;
  inputCount?: number;
  outputCount?: number;
  documentCount: number;
  provider?: string | null;
} {
  const chunkCount = metrics?.chunkCount;
  const indexedChunkCount = metrics?.indexedChunkCount;
  const pageCount = metrics?.pageCount;

  return {
    durationMs: metrics?.durationMs,
    inputCount: chunkCount,
    outputCount: indexedChunkCount ?? chunkCount ?? pageCount,
    documentCount: 1,
    provider: metrics?.provider ?? null
  };
}

function getProviderTelemetryErrorCode(telemetry: AnthropicModelCallTelemetry): string {
  return telemetry.providerStatus === null
    ? "PROVIDER_REQUEST_FAILED"
    : `PROVIDER_STATUS_${telemetry.providerStatus}`;
}

async function recordMetadataProviderTelemetry(input: {
  userId: string;
  documentId: string;
  processingRunId: string;
  telemetry: AnthropicModelCallTelemetry;
  sequence: number;
}): Promise<void> {
  const now = new Date();
  const capacityWaitMs = input.telemetry.slotWaitMs + input.telemetry.cooldownWaitMs;
  const latencyStartedAt = new Date(now.getTime() - input.telemetry.providerLatencyMs);
  const baseScope = {
    userId: input.userId,
    documentId: input.documentId,
    processingRunId: input.processingRunId,
    phaseType: "DOCUMENT_PROCESSING" as const,
    provider: input.telemetry.provider,
    model: input.telemetry.model
  };
  const dedupePrefix = `document:${input.documentId}:run:${input.processingRunId}:metadata:${input.telemetry.operation}:${input.sequence}`;

  try {
    if (capacityWaitMs > 0) {
      await completeWorkflowPhaseTiming({
        ...baseScope,
        phaseName: `${input.telemetry.operation}:provider_slot_wait`,
        startedAt: new Date(latencyStartedAt.getTime() - capacityWaitMs),
        now: latencyStartedAt,
        durationMs: capacityWaitMs,
        documentCount: 1,
        dedupeKey: `${dedupePrefix}:provider_slot_wait`
      });
    }

    const latencyTiming = {
      ...baseScope,
      phaseName: `${input.telemetry.operation}:provider_latency`,
      startedAt: latencyStartedAt,
      now,
      durationMs: input.telemetry.providerLatencyMs,
      inputCount: input.telemetry.inputTokens,
      outputCount: input.telemetry.outputTokens,
      cacheCreationInputTokens: input.telemetry.cacheCreationInputTokens,
      cacheReadInputTokens: input.telemetry.cacheReadInputTokens,
      estimatedCostUsd: input.telemetry.estimatedCostUsd,
      documentCount: 1,
      dedupeKey: `${dedupePrefix}:provider_latency`
    };

    if (input.telemetry.status === "completed") {
      await completeWorkflowPhaseTiming(latencyTiming);
    } else {
      await failWorkflowPhaseTiming({
        ...latencyTiming,
        error: null,
        errorClass: "ModelProviderRequest",
        errorCode: getProviderTelemetryErrorCode(input.telemetry)
      });
    }

    await completeWorkflowPhaseTiming({
      ...baseScope,
      phaseName: `${input.telemetry.operation}:provider_retry_count`,
      startedAt: now,
      now,
      durationMs: 0,
      inputCount: input.telemetry.retryCount,
      documentCount: 1,
      dedupeKey: `${dedupePrefix}:provider_retry_count`
    });
  } catch (error) {
    logServerError("Metadata extraction provider telemetry persistence failed.", error, {
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      operation: input.telemetry.operation,
      provider: input.telemetry.provider,
      model: input.telemetry.model
    });
  }
}

function createMetadataProviderTelemetryRecorder(input: {
  userId: string;
  documentId: string;
  processingRunId: string;
}): (telemetry: AnthropicModelCallTelemetry) => Promise<void> {
  const sequenceByOperation = new Map<AnthropicModelOperation, number>();

  return async (telemetry) => {
    const sequence = (sequenceByOperation.get(telemetry.operation) ?? 0) + 1;
    sequenceByOperation.set(telemetry.operation, sequence);
    await recordMetadataProviderTelemetry({
      ...input,
      telemetry,
      sequence
    });
  };
}

async function recordStartedDocumentProcessingPhaseTiming(input: {
  userId: string;
  documentId: string;
  processingRunId: string;
  stage: DocumentProcessingStageType;
  startedAt: Date;
}): Promise<string | null> {
  const dedupeKey = documentProcessingPhaseTimingDedupeKey(input);

  try {
    const timing = await startDocumentProcessingPhaseTiming({
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: input.stage,
      startedAt: input.startedAt,
      dedupeKey,
      documentCount: 1
    });

    return timing.id;
  } catch (error) {
    logServerError("Document processing phase timing start failed.", error, documentProcessingPhaseTimingLogContext(input));
    return null;
  }
}

async function recordCompletedDocumentProcessingPhaseTiming(input: {
  id?: string | null;
  userId: string;
  documentId: string;
  processingRunId: string;
  stage: DocumentProcessingStageType;
  startedAt?: Date;
  now?: Date;
  metrics?: ProcessingStageMetrics;
}): Promise<void> {
  const dedupeKey = documentProcessingPhaseTimingDedupeKey(input);

  try {
    await completeDocumentProcessingPhaseTiming({
      id: input.id ?? undefined,
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: input.stage,
      startedAt: input.startedAt,
      now: input.now,
      dedupeKey,
      ...toDocumentProcessingPhaseTelemetry(input.metrics)
    });
  } catch (error) {
    logServerError("Document processing phase timing completion failed.", error, documentProcessingPhaseTimingLogContext(input));
  }
}

async function recordFailedDocumentProcessingPhaseTiming(input: {
  id?: string | null;
  userId: string;
  documentId: string;
  processingRunId: string;
  stage: DocumentProcessingStageType;
  startedAt?: Date;
  now?: Date;
  metrics?: ProcessingStageMetrics;
  error: unknown;
  errorCode?: string | null;
}): Promise<void> {
  const dedupeKey = documentProcessingPhaseTimingDedupeKey(input);

  try {
    await failDocumentProcessingPhaseTiming({
      id: input.id ?? undefined,
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: input.stage,
      startedAt: input.startedAt,
      now: input.now,
      dedupeKey,
      error: input.error,
      errorCode: input.errorCode,
      ...toDocumentProcessingPhaseTelemetry(input.metrics)
    });
  } catch (error) {
    logServerError("Document processing phase timing failure persistence failed.", error, documentProcessingPhaseTimingLogContext(input));
  }
}

async function runProcessingStage<T>(input: {
  userId: string;
  stage: ProcessingStage;
  documentId: string;
  processingRunId?: string;
  action: () => Promise<T> | T;
  resultContext?: (result: T) => LogContext;
  metricsContext?: (result: T) => Parameters<typeof completeDocumentProcessingStage>[0]["metrics"];
  completeWhen?: (result: T) => boolean;
}): Promise<T> {
  const config = PROCESSING_STAGE_CONFIG[input.stage];
  const startedAt = Date.now();
  const startedAtDate = new Date(startedAt);
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let didTimeout = false;
  const processingRunId = input.processingRunId;
  let phaseTimingId: string | null = null;

  logServerInfo("Document processing stage started.", {
    documentId: input.documentId,
    stage: input.stage,
    timeoutMs: config.timeoutMs
  });

  if (processingRunId) {
    await startDocumentProcessingStage({
      documentId: input.documentId,
      processingRunId,
      stage: input.stage
    });
    phaseTimingId = await recordStartedDocumentProcessingPhaseTiming({
      userId: input.userId,
      documentId: input.documentId,
      processingRunId,
      stage: input.stage,
      startedAt: startedAtDate
    });
  }

  const operation = Promise.resolve().then(input.action);
  operation.catch(() => undefined);

  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      didTimeout = true;
      reject(createStageTimeoutError(input.stage));
    }, config.timeoutMs);
  });

  try {
    const result = await Promise.race([operation, timeout]);
    const durationMs = Date.now() - startedAt;
    const metrics = {
      ...input.metricsContext?.(result),
      durationMs
    };
    if (processingRunId) {
      const shouldComplete = input.completeWhen?.(result) ?? true;
      const stageTransition = shouldComplete ? completeDocumentProcessingStage : skipDocumentProcessingStage;
      await stageTransition({
        documentId: input.documentId,
        processingRunId,
        stage: input.stage,
        metrics
      });
      await recordCompletedDocumentProcessingPhaseTiming({
        id: phaseTimingId,
        userId: input.userId,
        documentId: input.documentId,
        processingRunId,
        stage: input.stage,
        startedAt: startedAtDate,
        metrics
      });
    }
    logServerInfo("Document processing stage completed.", {
      documentId: input.documentId,
      stage: input.stage,
      durationMs,
      ...input.resultContext?.(result)
    });
    return result;
  } catch (error) {
    const stageError = error instanceof AppError ? error : createStageFailureError(input.stage, error);
    const durationMs = Date.now() - startedAt;
    if (processingRunId) {
      const metrics = {
        durationMs
      };
      await failDocumentProcessingStage({
        documentId: input.documentId,
        processingRunId,
        stage: input.stage,
        failureReason: stageError.message,
        metrics
      });
      await recordFailedDocumentProcessingPhaseTiming({
        id: phaseTimingId,
        userId: input.userId,
        documentId: input.documentId,
        processingRunId,
        stage: input.stage,
        startedAt: startedAtDate,
        metrics,
        error: stageError,
        errorCode: getSafeProviderErrorCode(stageError)
      });
    }
    logServerError(
      didTimeout ? "Document processing stage timed out." : "Document processing stage failed.",
      stageError,
      {
        documentId: input.documentId,
        stage: input.stage,
        durationMs,
        ...stageFailureLogContext(error)
      }
    );
    throw stageError;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

async function failProcessingRunFromError(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
  error: unknown;
}): Promise<ProcessDocumentResult> {
  const failureReason = getFailureReason(input.error);
  logServerError("Document processing failed.", input.error, {
    documentId: input.documentId,
    processingRunId: input.processingRunId
  });
  try {
    const failedDocument = await markProcessingRunFailed({
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      failureReason
    });

    if (!failedDocument) {
      return {
        documentId: input.documentId,
        status: "SKIPPED"
      };
    }
  } catch (statusError) {
    logServerError("Could not mark failed document.", statusError, { documentId: input.documentId });
  }
  await recordAuditEvent({
    userId: input.userId,
    documentId: input.documentId,
    action: "EXTRACTION_FAILED",
    metadata: {
      reason: failureReason
    }
  });

  return {
    documentId: input.documentId,
    status: "FAILED"
  };
}

async function runOptionalMetadataExtraction(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
  rawText: string | null;
  documentTypeHint: DocumentType;
}): Promise<void> {
  try {
    const recordProviderTelemetry = createMetadataProviderTelemetryRecorder({
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId
    });

    await runProcessingStage({
      userId: input.userId,
      stage: "METADATA_EXTRACTION",
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      action: async () => {
        if (input.rawText === null) {
          throw new AppError("Structured extraction requires extracted text. Please retry document processing.", "PROCESSING_FAILED", 500);
        }

        const detectedDocumentType = await detectDocumentTypeFromText({
          rawText: input.rawText,
          documentTypeHint: input.documentTypeHint,
          onTelemetry: recordProviderTelemetry
        });

        const savedTypeDocument = await saveDocumentMetadataExtractionDocumentType({
          documentId: input.documentId,
          userId: input.userId,
          processingRunId: input.processingRunId,
          documentType: detectedDocumentType
        });

        if (!savedTypeDocument) {
          throw new AppError("Processing run is no longer current.", "CONFLICT", 409);
        }

        const structuredExtraction = await extractStructuredFieldsForDocumentType({
          rawText: input.rawText,
          documentType: detectedDocumentType,
          documentTypeHint: input.documentTypeHint,
          onTelemetry: recordProviderTelemetry
        });

        const savedExtractionDocument = await saveDocumentMetadataExtraction({
          documentId: input.documentId,
          userId: input.userId,
          processingRunId: input.processingRunId,
          documentType: detectedDocumentType,
          extraction: {
            fields: structuredExtraction.fields,
            confidence: structuredExtraction.confidence
          }
        });

        if (!savedExtractionDocument) {
          throw new AppError("Processing run is no longer current.", "CONFLICT", 409);
        }

        return structuredExtraction;
      },
      resultContext: (result) => ({
        documentType: result.documentType,
        confidence: result.confidence
      })
    });
  } catch (metadataError) {
    logServerError("Optional structured extraction failed.", metadataError, {
      documentId: input.documentId,
      processingRunId: input.processingRunId
    });
  }
}

async function queueOptionalMetadataExtraction(input: {
  documentId: string;
  userId: string;
  processingRunId: string;
  chunkCount?: number;
}): Promise<boolean> {
  try {
    await enqueueDocumentMetadataExtraction({
      documentId: input.documentId,
      userId: input.userId,
      processingRunId: input.processingRunId
    });

    return true;
  } catch (metadataQueueError) {
    const stageError = new AppError(DOCUMENT_METADATA_EXTRACTION_QUEUE_FAILURE_REASON, "PROCESSING_FAILED", 502);
    const failedAt = new Date();
    const metrics = {
      ...(input.chunkCount !== undefined ? { chunkCount: input.chunkCount } : {}),
      durationMs: 0
    };
    logServerError("Optional metadata extraction queue unavailable.", metadataQueueError, {
      documentId: input.documentId,
      processingRunId: input.processingRunId
    });

    try {
      await failDocumentProcessingStage({
        documentId: input.documentId,
        processingRunId: input.processingRunId,
        stage: "METADATA_EXTRACTION",
        failureReason: stageError.message,
        metrics
      });
      await recordFailedDocumentProcessingPhaseTiming({
        userId: input.userId,
        documentId: input.documentId,
        processingRunId: input.processingRunId,
        stage: "METADATA_EXTRACTION",
        startedAt: failedAt,
        now: failedAt,
        metrics,
        error: stageError,
        errorCode: stageError.code
      });
    } catch (stagePersistenceError) {
      logServerError("Could not mark optional metadata extraction queue failure.", stagePersistenceError, {
        documentId: input.documentId,
        processingRunId: input.processingRunId
      });
    }

    return false;
  }
}

export async function processDocument(input: ProcessDocumentInput): Promise<ProcessDocumentResult> {
  const claim = await claimDocumentForProcessing(input);

  if (!claim) {
    return {
      documentId: input.documentId,
      status: "SKIPPED"
    };
  }

  const { document, processingRunId, previousStatus, previousFailureReason } = claim;

  try {
    await recordAuditEvent({
      userId: input.userId,
      documentId: document.id,
      action: "EXTRACTION_STARTED",
      metadata: {
        previousStatus,
        processingRunId
      }
    });

    await initializeDocumentProcessingStages({
      documentId: document.id,
      processingRunId
    });

    const workerStartDelayMs = getWorkerStartDelayMs(claim.queueStartedAt, claim.workerClaimedAt);
    await completeDocumentProcessingStage({
      documentId: document.id,
      processingRunId,
      stage: "QUEUED",
      metrics: {
        ...(workerStartDelayMs !== undefined ? {
          durationMs: workerStartDelayMs,
          queueWaitMs: workerStartDelayMs,
          workerStartDelayMs
        } : {})
      }
    });
    await recordCompletedDocumentProcessingPhaseTiming({
      userId: input.userId,
      documentId: document.id,
      processingRunId,
      stage: "QUEUED",
      startedAt: claim.queueStartedAt ?? undefined,
      now: claim.workerClaimedAt,
      metrics: {
        ...(workerStartDelayMs !== undefined ? {
          durationMs: workerStartDelayMs,
          queueWaitMs: workerStartDelayMs,
          workerStartDelayMs
        } : {})
      }
    });

    const embeddingRecoveryProgress = await getRecoverableEmbeddingIndexingProgress({
      documentId: document.id,
      previousStatus,
      previousFailureReason
    });
    if (embeddingRecoveryProgress) {
      await skipPreservedExtractionStages({
        documentId: document.id,
        processingRunId,
        progress: embeddingRecoveryProgress
      });
      await enqueueDocumentEmbeddingIndexing({
        documentId: document.id,
        userId: input.userId,
        processingRunId,
        indexingSliceSize: EMBEDDING_INDEXING_RECOVERY_SLICE_SIZE
      });
      logServerInfo("Document processing resumed partial embedding indexing.", {
        documentId: document.id,
        processingRunId,
        chunkCount: embeddingRecoveryProgress.totalChunkCount,
        indexedChunkCount: embeddingRecoveryProgress.indexedChunkCount
      });

      return {
        documentId: document.id,
        status: "PROCESSING"
      };
    }

    const ocrResult = await runProcessingStage({
      userId: input.userId,
      stage: "TEXT_EXTRACTION",
      documentId: document.id,
      processingRunId,
      action: () => extractRawText({
        storagePath: document.storagePath,
        mimeType: document.mimeType
      }),
      metricsContext: (result) => ({
        provider: result.ocrProvider,
        pageCount: result.pageCount ?? undefined
      }),
      resultContext: (result) => ({
        ocrProvider: result.ocrProvider,
        pageCount: result.pageCount,
        rawTextCharacters: result.rawText.length,
        confidence: result.confidence
      })
    });

    const chunks = await runProcessingStage({
      userId: input.userId,
      stage: "CHUNKING",
      documentId: document.id,
      processingRunId,
      action: async () => {
        const preparedChunks = prepareDocumentChunks({
          rawText: ocrResult.rawText,
          pageCount: ocrResult.pageCount
        });
        const savedTextDocument = await saveDocumentProcessingText({
          documentId: document.id,
          processingRunId,
          rawText: ocrResult.rawText,
          pageCount: ocrResult.pageCount,
          expectedChunkCount: preparedChunks.length,
          replaceChunks: async (tx) => {
            await replaceDocumentChunks(tx, {
              documentId: document.id,
              chunks: preparedChunks
            });
          }
        });

        if (!savedTextDocument) {
          throw new AppError("Processing run is no longer current.", "CONFLICT", 409);
        }

        return preparedChunks;
      },
      metricsContext: (result) => ({
        chunkCount: result.length,
        pageCount: ocrResult.pageCount ?? undefined
      }),
      resultContext: (result) => ({
        rawTextCharacters: ocrResult.rawText.length,
        pageCount: ocrResult.pageCount,
        chunkCount: result.length
      })
    });

    if (chunks.length === 0) {
      logServerInfo("Document chunking completed with no chunks.", {
        documentId: document.id,
        processingRunId
      });
    }

    try {
      await enqueueDocumentEmbeddingIndexing({
        documentId: document.id,
        userId: input.userId,
        processingRunId
      });
    } catch (queueError) {
      const stageError = new AppError(DOCUMENT_EMBEDDING_QUEUE_FAILURE_REASON, "PROCESSING_FAILED", 502);
      const failedAt = new Date();
      const metrics = {
        chunkCount: chunks.length,
        indexedChunkCount: 0,
        durationMs: 0
      };
      logServerError("Document embedding indexing queue unavailable.", queueError, {
        documentId: document.id,
        processingRunId
      });
      await failDocumentProcessingStage({
        documentId: document.id,
        processingRunId,
        stage: "EMBEDDING_INDEXING",
        failureReason: stageError.message,
        metrics
      });
      await recordFailedDocumentProcessingPhaseTiming({
        userId: input.userId,
        documentId: document.id,
        processingRunId,
        stage: "EMBEDDING_INDEXING",
        startedAt: failedAt,
        now: failedAt,
        metrics,
        error: stageError,
        errorCode: stageError.code
      });
      throw stageError;
    }

    logServerInfo("Document processing queued embedding indexing.", {
      documentId: document.id,
      processingRunId,
      chunkCount: chunks.length
    });

    return {
      documentId: document.id,
      status: "PROCESSING"
    };
  } catch (error) {
    return failProcessingRunFromError({
      documentId: input.documentId,
      userId: input.userId,
      processingRunId,
      error
    });
  }
}

export async function continueDocumentMetadataExtraction(
  input: ContinueDocumentMetadataExtractionInput
): Promise<ContinueDocumentMetadataExtractionResult> {
  const document = await getDocumentMetadataExtractionRun(input);

  if (!document) {
    return {
      documentId: input.documentId,
      status: "SKIPPED"
    };
  }

  await runOptionalMetadataExtraction({
    documentId: document.id,
    userId: input.userId,
    processingRunId: input.processingRunId,
    rawText: document.rawText,
    documentTypeHint: document.documentType
  });

  return {
    documentId: document.id,
    status: document.status === "EXTRACTED" ? "EXTRACTED" : "PROCESSING"
  };
}

export async function continueDocumentEmbeddingIndexing(
  input: ContinueDocumentEmbeddingIndexingInput
): Promise<ContinueDocumentEmbeddingIndexingResult> {
  const document = await getCurrentProcessingRunDocument(input);

  if (!document) {
    return {
      documentId: input.documentId,
      status: "SKIPPED"
    };
  }

  try {
    const indexingResult = await runProcessingStage({
      userId: input.userId,
      stage: "EMBEDDING_INDEXING",
      documentId: document.id,
      processingRunId: input.processingRunId,
      action: async () => {
        const result = await indexDocumentChunksForProcessing({
          documentId: document.id,
          indexingSliceSize: input.indexingSliceSize,
          onBatchIndexed: async (progress) => {
            const touched = await heartbeatDocumentProcessingStage({
              documentId: document.id,
              processingRunId: input.processingRunId,
              stage: "EMBEDDING_INDEXING",
              metrics: {
                provider: progress.provider,
                chunkCount: progress.totalChunkCount,
                indexedChunkCount: progress.indexedChunkCount
              }
            });

            if (!touched) {
              throw new AppError("Processing run is no longer current.", "CONFLICT", 409);
            }
          }
        });

        if (result.remainingUnembeddedChunkCount !== 0) {
          throw new AppError("Embedding indexing failed. Please retry document processing.", "PROCESSING_FAILED", 502, {
            expectedChunkCount: result.totalChunkCount,
            indexedChunkCount: result.indexedChunkCount,
            remainingUnembeddedChunkCount: result.remainingUnembeddedChunkCount
          });
        }

        return result;
      },
      metricsContext: (result) => ({
        provider: result.provider,
        chunkCount: result.totalChunkCount,
        indexedChunkCount: result.indexedChunkCount
      }),
      resultContext: (result) => ({
        indexedChunkCount: result.indexedChunkCount,
        expectedChunkCount: result.totalChunkCount,
        newlyIndexedChunkCount: result.newlyIndexedChunkCount
      })
    });

    const extractedDocument = await runProcessingStage({
      userId: input.userId,
      stage: "READY_FOR_CHECKLIST",
      documentId: document.id,
      processingRunId: input.processingRunId,
      action: () => markProcessingRunExtracted({
        documentId: document.id,
        processingRunId: input.processingRunId
      }),
      completeWhen: (result) => result !== null,
      resultContext: (result) => ({
        status: result?.status ?? "SKIPPED"
      })
    });

    if (!extractedDocument) {
      logServerError("Document processing completion skipped for stale run.", new Error("Processing run is no longer current."), {
        documentId: document.id,
        processingRunId: input.processingRunId
      });

      return {
        documentId: document.id,
        status: "SKIPPED"
      };
    }

    await recordAuditEvent({
      userId: input.userId,
      documentId: document.id,
      action: "EXTRACTION_COMPLETED",
      metadata: {
        documentType: document.documentType,
        confidence: document.extraction?.confidence ?? null,
        pageCount: document.pageCount,
        chunkCount: indexingResult.totalChunkCount,
        embeddedChunkCount: indexingResult.indexedChunkCount,
        structuredExtractionStatus: document.extraction ? "COMPLETED" : "PENDING"
      }
    });

    const metadataQueued = await queueOptionalMetadataExtraction({
      documentId: document.id,
      userId: input.userId,
      processingRunId: input.processingRunId,
      chunkCount: indexingResult.totalChunkCount
    });

    logServerInfo("Document processing queued background metadata extraction.", {
      documentId: document.id,
      processingRunId: input.processingRunId,
      metadataQueued
    });

    return {
      documentId: document.id,
      status: "EXTRACTED"
    };
  } catch (error) {
    const result = await failProcessingRunFromError({
      documentId: input.documentId,
      userId: input.userId,
      processingRunId: input.processingRunId,
      error
    });

    return {
      documentId: result.documentId,
      status: result.status === "PROCESSING" ? "FAILED" : result.status
    };
  }
}

export async function recoverDocumentProcessingRuns(
  batchSize = DOCUMENT_PROCESSING_RECOVERY_DEFAULT_BATCH_SIZE
): Promise<RecoverDocumentProcessingRunsResult> {
  let candidates: Awaited<ReturnType<typeof listRecoverableDocumentProcessingRuns>>;
  try {
    candidates = await listRecoverableDocumentProcessingRuns(batchSize);
  } catch (error) {
    if (!isTransientDatabaseError(error)) {
      throw error;
    }

    logServerInfo("Document processing recovery deferred because the database is busy.", {
      phase: "scan",
      failureCode: getSafeDatabaseErrorCode(error)
    });

    return {
      scanned: 0,
      processed: 0,
      processing: 0,
      extracted: 0,
      failed: 0,
      skipped: 0,
      deferred: 0
    };
  }
  const result: RecoverDocumentProcessingRunsResult = {
    scanned: candidates.length,
    processed: 0,
    processing: 0,
    extracted: 0,
    failed: 0,
    skipped: 0,
    deferred: 0
  };

  for (const [index, candidate] of candidates.entries()) {
    const recoveryStage = getRecoverableDocumentStage(candidate);
    let outcome:
      | ContinueDocumentEmbeddingIndexingResult
      | ContinueDocumentMetadataExtractionResult
      | ProcessDocumentResult;

    try {
      if (recoveryStage?.stage === "METADATA_EXTRACTION") {
        outcome = await continueDocumentMetadataExtraction({
          documentId: candidate.id,
          userId: candidate.userId,
          processingRunId: recoveryStage.processingRunId
        });
      } else if (
        candidate.status === "PROCESSING" &&
        recoveryStage &&
        (recoveryStage.stage === "EMBEDDING_INDEXING" || recoveryStage.stage === "READY_FOR_CHECKLIST")
      ) {
        outcome = await continueDocumentEmbeddingIndexing({
          documentId: candidate.id,
          userId: candidate.userId,
          processingRunId: recoveryStage.processingRunId
        });
      } else {
        outcome = await processDocument({
          documentId: candidate.id,
          userId: candidate.userId
        });
      }
    } catch (error) {
      if (!isTransientDatabaseError(error)) {
        throw error;
      }

      const deferredCount = candidates.length - index;
      result.deferred += deferredCount;
      logServerInfo("Document processing recovery backed off because the database is busy.", {
        documentId: candidate.id,
        phase: "process",
        deferredCount,
        failureCode: getSafeDatabaseErrorCode(error)
      });
      break;
    }

    result.processed += 1;
    if (outcome.status === "EXTRACTED") {
      result.extracted += 1;
    } else if (outcome.status === "FAILED") {
      result.failed += 1;
    } else if (outcome.status === "PROCESSING") {
      result.processing += 1;
    } else {
      result.skipped += 1;
    }
  }

  return result;
}
