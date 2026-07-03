import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { UPLOAD_IN_PROGRESS_MESSAGE } from "@/lib/constants";
import type { ApiErrorCode, UploadDocumentResponse } from "@/types/api";

const uploadResponseStatuses = new Set<UploadDocumentResponse["status"]>(["PENDING", "PROCESSING", "EXTRACTED", "FAILED"]);
const DEFAULT_CONCURRENT_UPLOAD_LIMIT = 3;
const DEFAULT_UPLOAD_RETRY_DELAYS_MS = [250, 750, 1500] as const;

export type UploadPipelineDocumentInput = {
  file: File;
  pipelineName: string;
  pipelineDescription: string;
  documentType: string;
  projectId: string;
  uploadRequestId?: string;
  retryDelaysMs?: readonly number[];
};

export type UploadDocumentInput = {
  file: File;
  displayName: string;
  description: string;
  documentType: string;
  projectId: string;
  uploadRequestId?: string;
  retryDelaysMs?: readonly number[];
};

export type ConcurrentUploadProgress = {
  completed: number;
  total: number;
  activeFileNames: string[];
};

export type UploadDocumentFailure = {
  file: File;
  error: Error;
};

export type ConcurrentUploadResult = {
  uploadResults: UploadDocumentResponse[];
  failures: UploadDocumentFailure[];
};

export class UploadDocumentError extends Error {
  readonly code: ApiErrorCode | null;
  readonly status: number | null;

  constructor(message: string, input: { code?: ApiErrorCode | null; status?: number | null } = {}) {
    super(message);
    this.name = "UploadDocumentError";
    this.code = input.code ?? null;
    this.status = input.status ?? null;
  }
}

export function isUploadDocumentResponse(value: unknown): value is UploadDocumentResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<UploadDocumentResponse>;
  return (
    typeof candidate.documentId === "string" &&
    typeof candidate.status === "string" &&
    uploadResponseStatuses.has(candidate.status as UploadDocumentResponse["status"]) &&
    typeof candidate.queued === "boolean" &&
    (candidate.queueMode === "inngest" || candidate.queueMode === "outbox" || candidate.queueMode === "failed") &&
    (candidate.failureReason === undefined || candidate.failureReason === null || typeof candidate.failureReason === "string")
  );
}

async function readUploadResponsePayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function normalizeConcurrencyLimit(limit: number | undefined, total: number): number {
  const requestedLimit = limit ?? DEFAULT_CONCURRENT_UPLOAD_LIMIT;
  if (!Number.isFinite(requestedLimit)) {
    return Math.min(DEFAULT_CONCURRENT_UPLOAD_LIMIT, total);
  }

  return Math.min(Math.max(1, Math.floor(requestedLimit)), total);
}

function toUploadError(error: unknown): Error {
  return error instanceof Error ? error : new Error("Document upload failed.");
}

function shouldRetryUploadError(error: unknown): boolean {
  if (!(error instanceof UploadDocumentError)) {
    return true;
  }

  if (error.status === null) {
    return true;
  }

  if (error.status >= 500) {
    return true;
  }

  return error.status === 409 && error.code === "CONFLICT" && error.message === UPLOAD_IN_PROGRESS_MESSAGE;
}

async function waitForRetry(delayMs: number): Promise<void> {
  if (delayMs <= 0) {
    return;
  }

  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, delayMs);
  });
}

function isCompletedUploadResult(value: UploadDocumentResponse | null): value is UploadDocumentResponse {
  return value !== null;
}

function isCompletedUploadFailure(value: UploadDocumentFailure | null): value is UploadDocumentFailure {
  return value !== null;
}

async function uploadDocumentOnce(input: UploadDocumentInput): Promise<UploadDocumentResponse> {
  const uploadData = new FormData();
  uploadData.append("file", input.file);
  uploadData.append("displayName", input.displayName);
  uploadData.append("description", input.description);
  uploadData.append("documentType", input.documentType);
  if (input.uploadRequestId) {
    uploadData.append("uploadRequestId", input.uploadRequestId);
  }
  if (input.projectId.length > 0) {
    uploadData.append("projectId", input.projectId);
  }

  const response = await fetch("/api/documents/upload", {
    method: "POST",
    body: uploadData
  });

  const payload = await readUploadResponsePayload(response);
  if (response.ok && isApiSuccessResponse<UploadDocumentResponse>(payload, isUploadDocumentResponse)) {
    return payload.data;
  }

  if (isApiErrorResponse(payload)) {
    throw new UploadDocumentError(payload.error, {
      code: payload.code,
      status: response.status
    });
  }

  throw new UploadDocumentError("Document upload failed.", {
    status: response.status
  });
}

export async function uploadDocument(input: UploadDocumentInput): Promise<UploadDocumentResponse> {
  const retryDelays = input.uploadRequestId ? input.retryDelaysMs ?? DEFAULT_UPLOAD_RETRY_DELAYS_MS : [];
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    try {
      return await uploadDocumentOnce(input);
    } catch (error) {
      lastError = error;
      const retryDelay = retryDelays[attempt];
      if (retryDelay === undefined || !shouldRetryUploadError(error)) {
        throw error;
      }

      await waitForRetry(retryDelay);
    }
  }

  throw toUploadError(lastError);
}

export async function uploadDocumentsConcurrently(input: {
  uploads: UploadDocumentInput[];
  concurrency?: number;
  onProgress?: (progress: ConcurrentUploadProgress) => void;
}): Promise<ConcurrentUploadResult> {
  const total = input.uploads.length;
  if (total === 0) {
    return {
      uploadResults: [],
      failures: []
    };
  }

  const concurrency = normalizeConcurrencyLimit(input.concurrency, total);
  const uploadResults: (UploadDocumentResponse | null)[] = Array.from({ length: total }, () => null);
  const failures: (UploadDocumentFailure | null)[] = Array.from({ length: total }, () => null);
  const activeFiles = new Map<number, string>();
  let completed = 0;
  let nextUploadIndex = 0;

  function reportProgress(): void {
    input.onProgress?.({
      completed,
      total,
      activeFileNames: Array.from(activeFiles.values())
    });
  }

  async function uploadNextAvailableFile(): Promise<void> {
    while (nextUploadIndex < total) {
      const uploadIndex = nextUploadIndex;
      nextUploadIndex += 1;
      const upload = input.uploads[uploadIndex];
      if (!upload) {
        return;
      }

      activeFiles.set(uploadIndex, upload.file.name);
      reportProgress();

      try {
        uploadResults[uploadIndex] = await uploadDocument(upload);
      } catch (error) {
        failures[uploadIndex] = {
          file: upload.file,
          error: toUploadError(error)
        };
      } finally {
        activeFiles.delete(uploadIndex);
        completed += 1;
        reportProgress();
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => uploadNextAvailableFile()));

  return {
    uploadResults: uploadResults.filter(isCompletedUploadResult),
    failures: failures.filter(isCompletedUploadFailure)
  };
}

export async function uploadPipelineDocument(input: UploadPipelineDocumentInput): Promise<UploadDocumentResponse> {
  return uploadDocument({
    file: input.file,
    displayName: input.pipelineName,
    description: input.pipelineDescription,
    documentType: input.documentType,
    projectId: input.projectId,
    uploadRequestId: input.uploadRequestId,
    retryDelaysMs: input.retryDelaysMs
  });
}
