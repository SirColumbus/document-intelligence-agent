import type { ArtifactType, DocumentStatus, DocumentType } from "@prisma/client";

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

export type DocumentSummary = {
  id: string;
  fileName: string;
  documentType: DocumentType;
  status: DocumentStatus;
  uploadDate: string;
  updatedAt: string;
  artifactCount: number;
  failureReason: string | null;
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

export type DocumentDetails = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  documentType: DocumentType;
  status: DocumentStatus;
  uploadDate: string;
  updatedAt: string;
  rawText: string | null;
  pageCount: number | null;
  failureReason: string | null;
  extraction: ExtractionDetails | null;
  artifacts: ArtifactSummary[];
};

export type UploadDocumentResponse = {
  documentId: string;
  status: DocumentStatus;
};

export type QueueExtractionResponse = {
  documentId: string;
  queued: boolean;
};

export type DeleteDocumentResponse = {
  documentId: string;
  deleted: boolean;
};

export type ArtifactRequest = {
  documentId: string;
  type: ArtifactType;
};

export type ArtifactRefineRequest = {
  instruction: string;
};
