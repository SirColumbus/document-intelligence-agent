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
  artifactCount: number;
  failureReason: string | null;
};

export type UploadDocumentResponse = {
  documentId: string;
  status: DocumentStatus;
};

export type ArtifactRequest = {
  documentId: string;
  type: ArtifactType;
};

export type ArtifactRefineRequest = {
  instruction: string;
};
