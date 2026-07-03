export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_PIPELINE_NAME_LENGTH = 50;
export const MAX_PIPELINE_DESCRIPTION_LENGTH = 500;
export const MAX_UPLOAD_REQUEST_ID_LENGTH = 128;
export const UPLOAD_IN_PROGRESS_MESSAGE = "Upload is already in progress. Please wait.";
export const MAX_PROJECT_NAME_LENGTH = 80;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 500;

export const ACCEPTED_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/tiff",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
] as const;

export type AcceptedMimeType = (typeof ACCEPTED_MIME_TYPES)[number];

export const ACCEPTED_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".docx"] as const;

export const UPLOAD_DOCUMENT_TYPE_VALUES = ["AUTO", "CONTRACT", "INVOICE", "REPORT", "FINANCIAL_STATEMENT"] as const;
export type UploadDocumentTypeValue = (typeof UPLOAD_DOCUMENT_TYPE_VALUES)[number];

export const RAW_TEXT_PROMPT_LIMIT = 100_000;
export const DOCUMENT_TYPE_PROMPT_LIMIT = 20_000;
export const STRUCTURED_EXTRACTION_PROMPT_LIMIT = 24_000;
