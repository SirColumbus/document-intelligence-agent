import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/server/prisma";
import { parseUploadDocumentTypeHint, parseUploadName, parseUploadProjectId, validateUploadDescription, validateUploadFile } from "@/lib/validation/upload";
import {
  claimFailedUploadDocumentForRetry,
  createDocument,
  createDocumentProcessingRunId,
  failDocumentProcessingStage,
  failDocumentProcessingPhaseTiming,
  findDocumentByUploadRequestId,
  markDocumentFailed,
  recordDocumentProcessingQueued
} from "@/lib/services/document-service";
import { completeWorkflowPhaseTiming, failWorkflowPhaseTiming } from "@/lib/timing";
import { addOwnedDocumentToProject, validateOwnedProjectId } from "@/lib/services/project-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import {
  DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME,
  DOCUMENT_QUEUE_FAILURE_REASON,
  requestDocumentProcessingQueueOutboxDispatch
} from "@/lib/services/processing/document-queue-service";
import { FILE_UPLOAD_FAILURE_REASON, deletePrivateFile, storePrivateFile } from "@/lib/services/storage-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl, requireSupabaseStorageConfig } from "@/lib/env";
import { AppError, badRequest, toApiError } from "@/lib/api-error";
import { logServerError, logServerInfo, type LogContext } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import { MAX_UPLOAD_REQUEST_ID_LENGTH, UPLOAD_IN_PROGRESS_MESSAGE } from "@/lib/constants";
import type { ApiSuccessResponse, UploadDocumentResponse, UploadDocumentsBatchFailure, UploadDocumentsBatchResponse } from "@/types/api";
import type { Document } from "@prisma/client";

export const dynamic = "force-dynamic";

const UPLOAD_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const SLOW_UPLOAD_REQUEST_LOG_MS = 2_000;
const TIMING_PRECISION_MS = 1;
const SERVER_BATCH_UPLOAD_CONCURRENCY_LIMIT = 3;

type UploadTimingLabel =
  | "env"
  | "auth"
  | "storage_config"
  | "form_data"
  | "validation"
  | "project_validation"
  | "idempotency"
  | "document_create"
  | "storage_upload"
  | "document_finalize"
  | "project_membership"
  | "audit_upload"
  | "queue_outbox"
  | "queue_wake"
  | "audit_queue"
  | "queue_failure_stage"
  | "upload_complete"
  | "revalidate"
  | "cleanup"
  | "failure_mark";

type UploadTimingEntry = {
  label: UploadTimingLabel;
  durationMs: number;
};

type UploadRequestTimer = {
  entries: UploadTimingEntry[];
  startedAtMs: number;
};

type UploadResponseLogContext = {
  outcome: "completed" | "existing" | "queue_failed" | "failed";
  documentId?: string | null;
  projectId?: string | null;
  fileSizeBytes?: number | null;
  queued?: boolean;
  status?: Document["status"];
  hasUploadRequestId?: boolean;
};

type DurableUploadTimingScope = {
  userId: string;
  documentId: string;
  processingRunId: string;
  projectId: string | null;
};

function createUploadRequestTimer(): UploadRequestTimer {
  return {
    entries: [],
    startedAtMs: performance.now()
  };
}

function roundTiming(durationMs: number): number {
  return Math.round(durationMs / TIMING_PRECISION_MS) * TIMING_PRECISION_MS;
}

async function timeUploadStep<T>(timer: UploadRequestTimer, label: UploadTimingLabel, work: () => Promise<T>): Promise<T> {
  const startedAtMs = performance.now();
  try {
    return await work();
  } finally {
    timer.entries.push({
      label,
      durationMs: roundTiming(performance.now() - startedAtMs)
    });
  }
}

function uploadPhaseTimingDedupeKey(input: DurableUploadTimingScope & { label: UploadTimingLabel }): string {
  return ["document-upload", input.documentId, input.processingRunId, input.label].join(":");
}

function uploadPhaseTimingLogContext(input: DurableUploadTimingScope & { label: UploadTimingLabel }): LogContext {
  return {
    documentId: input.documentId,
    processingRunId: input.processingRunId,
    uploadPhase: input.label
  };
}

async function recordCompletedUploadPhaseTiming(
  input: DurableUploadTimingScope & {
    label: UploadTimingLabel;
    startedAt: Date;
    now?: Date;
  }
): Promise<void> {
  const now = input.now ?? new Date();

  try {
    await completeWorkflowPhaseTiming({
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      projectId: input.projectId,
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: `UPLOAD:${input.label}`,
      dedupeKey: uploadPhaseTimingDedupeKey(input),
      startedAt: input.startedAt,
      now,
      durationMs: Math.max(now.getTime() - input.startedAt.getTime(), 0),
      documentCount: 1
    });
  } catch (timingError) {
    logServerError("Document upload phase timing completion failed.", timingError, uploadPhaseTimingLogContext(input));
  }
}

async function recordFailedUploadPhaseTiming(
  input: DurableUploadTimingScope & {
    label: UploadTimingLabel;
    startedAt: Date;
    now?: Date;
    error: unknown;
  }
): Promise<void> {
  const now = input.now ?? new Date();

  try {
    await failWorkflowPhaseTiming({
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      projectId: input.projectId,
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: `UPLOAD:${input.label}`,
      dedupeKey: uploadPhaseTimingDedupeKey(input),
      startedAt: input.startedAt,
      now,
      durationMs: Math.max(now.getTime() - input.startedAt.getTime(), 0),
      documentCount: 1,
      error: input.error
    });
  } catch (timingError) {
    logServerError("Document upload phase timing failure persistence failed.", timingError, uploadPhaseTimingLogContext(input));
  }
}

async function timeDurableUploadStep<T>(
  timer: UploadRequestTimer,
  label: UploadTimingLabel,
  scope: DurableUploadTimingScope,
  work: () => Promise<T>
): Promise<T> {
  const startedAt = new Date();

  try {
    const result = await timeUploadStep(timer, label, work);
    await recordCompletedUploadPhaseTiming({
      ...scope,
      label,
      startedAt
    });
    return result;
  } catch (error) {
    await recordFailedUploadPhaseTiming({
      ...scope,
      label,
      startedAt,
      error
    });
    throw error;
  }
}

async function recordFailedQueuedProcessingTiming(input: DurableUploadTimingScope & {
  startedAt: Date;
  error: unknown;
}): Promise<void> {
  const stageError = input.error instanceof AppError
    ? input.error
    : new AppError(DOCUMENT_QUEUE_FAILURE_REASON, "PROCESSING_FAILED", 500);

  try {
    await failDocumentProcessingPhaseTiming({
      userId: input.userId,
      documentId: input.documentId,
      processingRunId: input.processingRunId,
      stage: "QUEUED",
      startedAt: input.startedAt,
      now: new Date(),
      documentCount: 1,
      error: stageError,
      errorCode: stageError.code
    });
  } catch (timingError) {
    logServerError("Document processing queue failure timing persistence failed.", timingError, {
      documentId: input.documentId,
      processingRunId: input.processingRunId
    });
  }
}

function timeUploadStepSync<T>(timer: UploadRequestTimer, label: UploadTimingLabel, work: () => T): T {
  const startedAtMs = performance.now();
  try {
    return work();
  } finally {
    timer.entries.push({
      label,
      durationMs: roundTiming(performance.now() - startedAtMs)
    });
  }
}

function getUploadTotalDurationMs(timer: UploadRequestTimer): number {
  return roundTiming(performance.now() - timer.startedAtMs);
}

function toServerTimingHeader(timer: UploadRequestTimer, totalDurationMs: number): string {
  return [
    ...timer.entries.map((entry) => `${entry.label};dur=${entry.durationMs}`),
    `total;dur=${totalDurationMs}`
  ].join(", ");
}

function toUploadTimingLogContext(
  timer: UploadRequestTimer,
  totalDurationMs: number,
  context: UploadResponseLogContext
): LogContext {
  const timingContext: LogContext = {
    outcome: context.outcome,
    totalDurationMs,
    documentId: context.documentId,
    projectId: context.projectId,
    fileSizeBytes: context.fileSizeBytes,
    queued: context.queued,
    status: context.status,
    hasUploadRequestId: context.hasUploadRequestId
  };

  for (const entry of timer.entries) {
    timingContext[`timing_${entry.label}_ms`] = entry.durationMs;
  }

  return timingContext;
}

function withUploadTimingHeaders(init: ResponseInit | undefined, timer: UploadRequestTimer, totalDurationMs: number): ResponseInit {
  const headers = new Headers(init?.headers);
  headers.set("Server-Timing", toServerTimingHeader(timer, totalDurationMs));

  return {
    ...init,
    headers
  };
}

function logSlowUploadRequest(timer: UploadRequestTimer, totalDurationMs: number, context: UploadResponseLogContext): void {
  if (totalDurationMs < SLOW_UPLOAD_REQUEST_LOG_MS) {
    return;
  }

  logServerInfo("Document upload request completed slowly.", toUploadTimingLogContext(timer, totalDurationMs, context));
}

function jsonWithUploadTiming<TBody>(
  timer: UploadRequestTimer,
  body: TBody,
  context: UploadResponseLogContext,
  init?: ResponseInit
): NextResponse<TBody> {
  const totalDurationMs = getUploadTotalDurationMs(timer);
  logSlowUploadRequest(timer, totalDurationMs, context);
  return NextResponse.json(body, withUploadTimingHeaders(init, timer, totalDurationMs));
}

async function cleanUpUploadedFile(storagePath: string, documentId: string | null): Promise<boolean> {
  try {
    await deletePrivateFile(storagePath);
    return true;
  } catch (cleanupError) {
    logServerError("Could not clean up uploaded file after failed document upload.", cleanupError, {
      documentId
    });
    return false;
  }
}

function getFirstFormDataValue(formData: FormData, names: string[]): FormDataEntryValue | null {
  for (const name of names) {
    const value = formData.get(name);
    if (value !== null) {
      return value;
    }
  }

  return null;
}

function parseUploadRequestId(value: FormDataEntryValue | null): string | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw badRequest("Upload request id is invalid.");
  }

  const uploadRequestId = value.trim();
  if (
    uploadRequestId.length === 0 ||
    uploadRequestId.length > MAX_UPLOAD_REQUEST_ID_LENGTH ||
    !UPLOAD_REQUEST_ID_PATTERN.test(uploadRequestId)
  ) {
    throw badRequest("Upload request id is invalid.");
  }

  return uploadRequestId;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function isStoredUploadDocument(document: Document): boolean {
  return (
    document.storagePath !== "pending" &&
    document.failureReason !== FILE_UPLOAD_FAILURE_REASON &&
    (document.uploadCompletedAt !== null || document.failureReason === DOCUMENT_QUEUE_FAILURE_REASON)
  );
}

function validateIdempotentUploadPayload(input: {
  document: Document;
  file: File;
  displayName: string;
  documentType: Document["documentType"];
  description: string | null;
}): void {
  const documentMatchesRequest =
    input.document.fileName === input.file.name &&
    input.document.mimeType === input.file.type &&
    input.document.sizeBytes === input.file.size &&
    input.document.displayName === input.displayName &&
    input.document.documentType === input.documentType &&
    input.document.description === input.description;

  if (!documentMatchesRequest) {
    throw new AppError("Upload request does not match the original upload.", "CONFLICT", 409);
  }
}

function toUploadDocumentResponse(document: Document): UploadDocumentResponse {
  const queueFailed = document.status === "FAILED" && document.failureReason === DOCUMENT_QUEUE_FAILURE_REASON;
  return {
    documentId: document.id,
    status: document.status,
    processingRunId: document.processingRunId,
    queued: !queueFailed,
    queueMode: queueFailed ? "failed" : "outbox",
    ...(queueFailed ? { failureReason: document.failureReason } : {})
  };
}

async function resolveExistingUploadRequest(input: {
  userId: string;
  uploadRequestId: string;
  file: File;
  displayName: string;
  documentType: Document["documentType"];
  description: string | null;
}): Promise<
  | {
      type: "return";
      document: Document;
    }
  | {
      type: "retry";
      document: Document;
    }
  | null
> {
  const existingDocument = await findDocumentByUploadRequestId({
    userId: input.userId,
    uploadRequestId: input.uploadRequestId
  });

  if (!existingDocument) {
    return null;
  }

  validateIdempotentUploadPayload({
    document: existingDocument,
    file: input.file,
    displayName: input.displayName,
    documentType: input.documentType,
    description: input.description
  });

  if (isStoredUploadDocument(existingDocument)) {
    return {
      type: "return",
      document: existingDocument
    };
  }

  const retryDocument = await claimFailedUploadDocumentForRetry({
    userId: input.userId,
    uploadRequestId: input.uploadRequestId,
    failureReason: FILE_UPLOAD_FAILURE_REASON
  });

  if (!retryDocument) {
    if (existingDocument.status === "FAILED" && existingDocument.failureReason === FILE_UPLOAD_FAILURE_REASON) {
      throw new AppError(FILE_UPLOAD_FAILURE_REASON, "PROCESSING_FAILED", 500);
    }

    throw new AppError(UPLOAD_IN_PROGRESS_MESSAGE, "CONFLICT", 409);
  }

  return {
    type: "retry",
    document: retryDocument
  };
}

type ParsedUploadFile = {
  file: File;
  displayName: string;
  documentType: Document["documentType"];
  description: string | null;
  uploadRequestId: string | null;
};

type ParsedUploadRequest = {
  files: ParsedUploadFile[];
  requestedProjectId: string | null;
};

type UploadFileOperationSuccess = {
  ok: true;
  response: UploadDocumentResponse;
  logContext: UploadResponseLogContext;
};

type UploadFileOperationFailure = {
  ok: false;
  body: ReturnType<typeof toApiError>["body"];
  status: number;
  logContext: UploadResponseLogContext;
};

type UploadFileOperationResult = UploadFileOperationSuccess | UploadFileOperationFailure;
type UploadBatchOperationResult = {
  results: UploadDocumentsBatchResponse["results"];
  failures: UploadDocumentsBatchFailure[];
};

function isBatchUploadRequest(formData: FormData): boolean {
  return formData.get("mode") === "batch";
}

function parseSingleUploadRequest(formData: FormData): ParsedUploadRequest {
  const file = formData.get("file");
  if (!(file instanceof File)) {
    throw badRequest("A document file is required.");
  }

  validateUploadFile(file);
  return {
    files: [
      {
        file,
        displayName: parseUploadName(getFirstFormDataValue(formData, ["displayName", "documentName", "pipelineName"]), file.name),
        documentType: parseUploadDocumentTypeHint(formData.get("documentType")),
        description: validateUploadDescription(getFirstFormDataValue(formData, ["description", "pipelineDescription"])),
        uploadRequestId: parseUploadRequestId(formData.get("uploadRequestId"))
      }
    ],
    requestedProjectId: parseUploadProjectId(formData.get("projectId"))
  };
}

function parseBatchUploadRequest(formData: FormData): ParsedUploadRequest {
  const entries = formData.getAll("file");
  if (entries.length === 0) {
    throw badRequest("At least one document file is required.");
  }

  const displayNameEntries = formData.getAll("displayName");
  const uploadRequestIdEntries = formData.getAll("uploadRequestId");
  if (displayNameEntries.length !== entries.length) {
    throw badRequest("Every batch upload item must include a document name.");
  }

  if (uploadRequestIdEntries.length !== entries.length) {
    throw badRequest("Every batch upload item must include an upload request id.");
  }

  const documentType = parseUploadDocumentTypeHint(formData.get("documentType"));
  const description = validateUploadDescription(getFirstFormDataValue(formData, ["description", "pipelineDescription"]));

  return {
    files: entries.map((entry, index) => {
      if (!(entry instanceof File)) {
        throw badRequest("Every batch upload item must include a document file.");
      }

      validateUploadFile(entry);
      return {
        file: entry,
        displayName: parseUploadName(displayNameEntries[index] ?? null, entry.name),
        documentType,
        description,
        uploadRequestId: parseUploadRequestId(uploadRequestIdEntries[index] ?? null)
      };
    }),
    requestedProjectId: parseUploadProjectId(formData.get("projectId"))
  };
}

async function uploadDocumentFile(input: {
  timer: UploadRequestTimer;
  prisma: ReturnType<typeof getPrisma>;
  userId: string;
  projectId: string | null;
  upload: ParsedUploadFile;
}): Promise<UploadFileOperationResult> {
  let pendingDocumentId: string | null = null;
  let uploadedStoragePath: string | null = null;
  let uploadTimingScope: DurableUploadTimingScope | null = null;

  try {
    const uploadRequestId = input.upload.uploadRequestId;
    const existingUploadRequest = uploadRequestId
      ? await timeUploadStep(input.timer, "idempotency", () => resolveExistingUploadRequest({
          userId: input.userId,
          uploadRequestId,
          file: input.upload.file,
          displayName: input.upload.displayName,
          documentType: input.upload.documentType,
          description: input.upload.description
        }))
      : null;
    if (existingUploadRequest?.type === "return") {
      const uploadResponse = toUploadDocumentResponse(existingUploadRequest.document);
      return {
        ok: true,
        response: uploadResponse,
        logContext: {
          outcome: "existing",
          documentId: existingUploadRequest.document.id,
          projectId: input.projectId,
          fileSizeBytes: input.upload.file.size,
          queued: uploadResponse.queued,
          status: uploadResponse.status,
          hasUploadRequestId: Boolean(input.upload.uploadRequestId)
        }
      };
    }

    const processingRunId = createDocumentProcessingRunId();
    const placeholderDocument = existingUploadRequest?.type === "retry"
      ? existingUploadRequest.document
      : await (async () => {
          const startedAt = new Date();
          const createdDocument = await timeUploadStep(input.timer, "document_create", () => createDocument({
            userId: input.userId,
            fileName: input.upload.file.name,
            displayName: input.upload.displayName,
            mimeType: input.upload.file.type,
            sizeBytes: input.upload.file.size,
            storagePath: "pending",
            documentType: input.upload.documentType,
            description: input.upload.description,
            uploadRequestId
          }).catch(async (createError: unknown) => {
            if (!uploadRequestId || !isUniqueConstraintError(createError)) {
              throw createError;
            }

            const resolvedUploadRequest = await resolveExistingUploadRequest({
              userId: input.userId,
              uploadRequestId,
              file: input.upload.file,
              displayName: input.upload.displayName,
              documentType: input.upload.documentType,
              description: input.upload.description
            });

            if (resolvedUploadRequest?.type === "return") {
              return resolvedUploadRequest.document;
            }

            if (resolvedUploadRequest?.type === "retry") {
              return resolvedUploadRequest.document;
            }

            throw createError;
          }));

          if (!isStoredUploadDocument(createdDocument)) {
            await recordCompletedUploadPhaseTiming({
              userId: input.userId,
              documentId: createdDocument.id,
              processingRunId,
              projectId: input.projectId,
              label: "document_create",
              startedAt
            });
          }

          return createdDocument;
        })();
    pendingDocumentId = placeholderDocument.id;
    uploadTimingScope = {
      userId: input.userId,
      documentId: placeholderDocument.id,
      processingRunId,
      projectId: input.projectId
    };

    if (input.upload.uploadRequestId && isStoredUploadDocument(placeholderDocument)) {
      const uploadResponse = toUploadDocumentResponse(placeholderDocument);
      return {
        ok: true,
        response: uploadResponse,
        logContext: {
          outcome: "existing",
          documentId: placeholderDocument.id,
          projectId: input.projectId,
          fileSizeBytes: input.upload.file.size,
          queued: uploadResponse.queued,
          status: uploadResponse.status,
          hasUploadRequestId: Boolean(input.upload.uploadRequestId)
        }
      };
    }

    const storagePath = await timeDurableUploadStep(input.timer, "storage_upload", uploadTimingScope, () => storePrivateFile({
      userId: input.userId,
      documentId: placeholderDocument.id,
      fileName: input.upload.file.name,
      file: input.upload.file
    }));
    uploadedStoragePath = storagePath;

    const document = await timeDurableUploadStep(input.timer, "document_finalize", uploadTimingScope, () => input.prisma.document.update({
      where: { id: placeholderDocument.id },
      data: {
        storagePath,
        status: "PENDING",
        failureReason: null
      }
    }));

    const projectId = input.projectId;
    if (projectId) {
      await timeDurableUploadStep(input.timer, "project_membership", uploadTimingScope, () => addOwnedDocumentToProject({
        projectId,
        documentId: document.id,
        userId: input.userId,
        addedBy: input.userId
      }));
    }

    await timeDurableUploadStep(input.timer, "audit_upload", uploadTimingScope, () => recordAuditEvent({
      userId: input.userId,
      documentId: document.id,
      action: "DOCUMENT_UPLOADED",
      metadata: {
        documentId: document.id,
        fileName: document.fileName,
        mimeType: document.mimeType,
        sizeBytes: document.sizeBytes,
        documentTypeHint: document.documentType,
        projectId: input.projectId
      }
    }));

    pendingDocumentId = null;
    uploadedStoragePath = null;

    const queuedStageStartedAt = new Date();
    try {
      const queuedIntent = await timeDurableUploadStep(input.timer, "queue_outbox", uploadTimingScope, () => recordDocumentProcessingQueued({
        documentId: document.id,
        processingRunId,
        dispatch: {
          userId: input.userId,
          eventName: DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME
        }
      }));
      if (queuedIntent.outboxId) {
        const outboxId = queuedIntent.outboxId;
        await timeDurableUploadStep(input.timer, "queue_wake", uploadTimingScope, () => requestDocumentProcessingQueueOutboxDispatch({
          outboxId,
          documentId: document.id,
          processingRunId,
          userId: input.userId
        }));
      }
      await timeDurableUploadStep(input.timer, "audit_queue", uploadTimingScope, () => recordAuditEvent({
        userId: input.userId,
        documentId: document.id,
        action: "EXTRACTION_QUEUED",
        metadata: {
          status: document.status,
          queuedFrom: "upload",
          queueMode: "outbox"
        }
      }));
    } catch (queueError) {
      logServerError("Document processing queue request could not be recorded.", queueError, { documentId: document.id });
      await timeDurableUploadStep(input.timer, "queue_failure_stage", uploadTimingScope, () => failDocumentProcessingStage({
        documentId: document.id,
        processingRunId,
        stage: "QUEUED",
        failureReason: DOCUMENT_QUEUE_FAILURE_REASON
      }));
      await recordFailedQueuedProcessingTiming({
        ...uploadTimingScope,
        startedAt: queuedStageStartedAt,
        error: queueError
      });

      const failedDocument = await timeDurableUploadStep(input.timer, "failure_mark", uploadTimingScope, () => markDocumentFailed(document.id, DOCUMENT_QUEUE_FAILURE_REASON));
      await timeDurableUploadStep(input.timer, "upload_complete", uploadTimingScope, () => input.prisma.document.update({
        where: { id: failedDocument.id },
        data: { uploadCompletedAt: new Date() }
      }));
      timeUploadStepSync(input.timer, "revalidate", () => {
        revalidateWorkspaceViews(failedDocument.id);
      });

      const response: UploadDocumentResponse = {
        documentId: failedDocument.id,
        status: failedDocument.status,
        processingRunId,
        queued: false,
        queueMode: "failed",
        failureReason: failedDocument.failureReason
      };
      return {
        ok: true,
        response,
        logContext: {
          outcome: "queue_failed",
          documentId: failedDocument.id,
          projectId: input.projectId,
          fileSizeBytes: input.upload.file.size,
          queued: false,
          status: failedDocument.status,
          hasUploadRequestId: Boolean(input.upload.uploadRequestId)
        }
      };
    }

    await timeDurableUploadStep(input.timer, "upload_complete", uploadTimingScope, () => input.prisma.document.update({
      where: { id: document.id },
      data: { uploadCompletedAt: new Date() }
    }));
    timeUploadStepSync(input.timer, "revalidate", () => {
      revalidateWorkspaceViews(document.id);
    });

    const response: UploadDocumentResponse = {
      documentId: document.id,
      status: document.status,
      processingRunId,
      queued: true,
      queueMode: "outbox"
    };
    return {
      ok: true,
      response,
      logContext: {
        outcome: "completed",
        documentId: document.id,
        projectId: input.projectId,
        fileSizeBytes: input.upload.file.size,
        queued: true,
        status: document.status,
        hasUploadRequestId: Boolean(input.upload.uploadRequestId)
      }
    };
  } catch (error) {
    let failedStoragePath: string | undefined;

    if (uploadedStoragePath) {
      const storagePathToClean = uploadedStoragePath;
      const cleanedUp = uploadTimingScope
        ? await timeDurableUploadStep(input.timer, "cleanup", uploadTimingScope, () => cleanUpUploadedFile(storagePathToClean, pendingDocumentId))
        : await timeUploadStep(input.timer, "cleanup", () => cleanUpUploadedFile(storagePathToClean, pendingDocumentId));
      failedStoragePath = cleanedUp ? "pending" : storagePathToClean;
    }

    if (pendingDocumentId) {
      const failedDocumentId = pendingDocumentId;
      try {
        if (failedStoragePath) {
          if (uploadTimingScope) {
            await timeDurableUploadStep(input.timer, "failure_mark", uploadTimingScope, () => markDocumentFailed(failedDocumentId, FILE_UPLOAD_FAILURE_REASON, failedStoragePath));
          } else {
            await timeUploadStep(input.timer, "failure_mark", () => markDocumentFailed(failedDocumentId, FILE_UPLOAD_FAILURE_REASON, failedStoragePath));
          }
        } else {
          if (uploadTimingScope) {
            await timeDurableUploadStep(input.timer, "failure_mark", uploadTimingScope, () => markDocumentFailed(failedDocumentId, FILE_UPLOAD_FAILURE_REASON));
          } else {
            await timeUploadStep(input.timer, "failure_mark", () => markDocumentFailed(failedDocumentId, FILE_UPLOAD_FAILURE_REASON));
          }
        }
      } catch (statusError) {
        logServerError("Could not mark failed upload document.", statusError, { documentId: failedDocumentId });
      }
    }

    logServerError("Document upload failed.", error);
    const apiError = toApiError(error);
    return {
      ok: false,
      body: apiError.body,
      status: apiError.status,
      logContext: {
        outcome: "failed",
        documentId: pendingDocumentId,
        projectId: input.projectId,
        fileSizeBytes: input.upload.file.size,
        queued: false,
        hasUploadRequestId: Boolean(input.upload.uploadRequestId)
      }
    };
  }
}

function toBatchFailure(index: number, upload: ParsedUploadFile, result: UploadFileOperationFailure): UploadDocumentsBatchFailure {
  return {
    index,
    fileName: upload.file.name,
    uploadRequestId: upload.uploadRequestId,
    error: result.body.error,
    code: result.body.code,
    status: result.status
  };
}

function isCompletedBatchResult(
  result: UploadDocumentsBatchResponse["results"][number] | null
): result is UploadDocumentsBatchResponse["results"][number] {
  return result !== null;
}

function isCompletedBatchFailure(failure: UploadDocumentsBatchFailure | null): failure is UploadDocumentsBatchFailure {
  return failure !== null;
}

async function processBatchUploads(input: {
  timer: UploadRequestTimer;
  prisma: ReturnType<typeof getPrisma>;
  userId: string;
  projectId: string | null;
  uploads: ParsedUploadFile[];
}): Promise<UploadBatchOperationResult> {
  const results: Array<UploadDocumentsBatchResponse["results"][number] | null> = Array.from(
    { length: input.uploads.length },
    () => null
  );
  const failures: Array<UploadDocumentsBatchFailure | null> = Array.from(
    { length: input.uploads.length },
    () => null
  );
  const workerCount = Math.min(SERVER_BATCH_UPLOAD_CONCURRENCY_LIMIT, input.uploads.length);
  let nextUploadIndex = 0;

  async function uploadNextAvailableFile(): Promise<void> {
    while (nextUploadIndex < input.uploads.length) {
      const index = nextUploadIndex;
      nextUploadIndex += 1;
      const upload = input.uploads[index];
      if (!upload) {
        return;
      }

      const result = await uploadDocumentFile({
        timer: input.timer,
        prisma: input.prisma,
        userId: input.userId,
        projectId: input.projectId,
        upload
      });

      if (result.ok) {
        results[index] = {
          index,
          fileName: upload.file.name,
          uploadRequestId: upload.uploadRequestId,
          result: result.response
        };
      } else {
        failures[index] = toBatchFailure(index, upload, result);
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => uploadNextAvailableFile()));

  return {
    results: results.filter(isCompletedBatchResult),
    failures: failures.filter(isCompletedBatchFailure)
  };
}

export async function POST(
  request: Request
): Promise<NextResponse<ApiSuccessResponse<UploadDocumentResponse | UploadDocumentsBatchResponse> | ReturnType<typeof toApiError>["body"]>> {
  const timer = createUploadRequestTimer();
  let projectIdForLog: string | null = null;
  let fileSizeBytesForLog: number | null = null;
  let hasUploadRequestIdForLog = false;

  try {
    timeUploadStepSync(timer, "env", () => {
      requireDatabaseUrl();
    });

    const user = await timeUploadStep(timer, "auth", () => requireCurrentUser());
    timeUploadStepSync(timer, "storage_config", () => {
      requireSupabaseStorageConfig();
    });

    const formData = await timeUploadStep(timer, "form_data", () => request.formData());
    const parsedRequest = timeUploadStepSync(timer, "validation", () => (
      isBatchUploadRequest(formData) ? parseBatchUploadRequest(formData) : parseSingleUploadRequest(formData)
    ));
    const firstUpload = parsedRequest.files[0];
    fileSizeBytesForLog = firstUpload?.file.size ?? null;
    hasUploadRequestIdForLog = parsedRequest.files.some((upload) => Boolean(upload.uploadRequestId));

    const projectId = await timeUploadStep(timer, "project_validation", () => validateOwnedProjectId(parsedRequest.requestedProjectId, user.id));
    projectIdForLog = projectId;
    const prisma = getPrisma();

    if (!isBatchUploadRequest(formData)) {
      const upload = parsedRequest.files[0];
      if (!upload) {
        throw badRequest("A document file is required.");
      }

      const result = await uploadDocumentFile({
        timer,
        prisma,
        userId: user.id,
        projectId,
        upload
      });

      if (result.ok) {
        return jsonWithUploadTiming(timer, {
          data: result.response
        }, result.logContext);
      }

      return jsonWithUploadTiming(timer, result.body, result.logContext, { status: result.status });
    }

    const { results, failures } = await processBatchUploads({
      timer,
      prisma,
      userId: user.id,
      projectId,
      uploads: parsedRequest.files
    });

    const batchResponse: UploadDocumentsBatchResponse = {
      totalCount: parsedRequest.files.length,
      successCount: results.length,
      failureCount: failures.length,
      results,
      failures
    };

    return jsonWithUploadTiming(timer, {
      data: batchResponse
    }, {
      outcome: failures.length > 0 ? "failed" : "completed",
      documentId: results.length === 1 ? results[0]?.result.documentId ?? null : null,
      projectId,
      fileSizeBytes: null,
      queued: failures.length === 0,
      hasUploadRequestId: hasUploadRequestIdForLog
    });
  } catch (error) {
    logServerError("Document upload failed.", error);
    const apiError = toApiError(error);
    return jsonWithUploadTiming(timer, apiError.body, {
      outcome: "failed",
      documentId: null,
      projectId: projectIdForLog,
      fileSizeBytes: fileSizeBytesForLog,
      queued: false,
      hasUploadRequestId: hasUploadRequestIdForLog
    }, { status: apiError.status });
  }
}
