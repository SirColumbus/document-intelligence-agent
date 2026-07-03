import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  MAX_PIPELINE_DESCRIPTION_LENGTH,
  MAX_PIPELINE_NAME_LENGTH,
  MAX_UPLOAD_BYTES
} from "@/lib/constants";
import { badRequest } from "@/lib/api-error";
import type { DocumentType } from "@prisma/client";

export type UploadFileInput = {
  name: string;
  type: string;
  size: number;
};

const acceptedDocumentTypes = ["CONTRACT", "INVOICE", "REPORT", "FINANCIAL_STATEMENT"] as const satisfies readonly DocumentType[];

export function validateUploadFile(file: UploadFileInput): void {
  const fileName = file.name.trim();
  if (!fileName) {
    throw badRequest("File name is required.");
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw badRequest("File must be 20MB or smaller.", { maxBytes: MAX_UPLOAD_BYTES });
  }

  if (!ACCEPTED_MIME_TYPES.includes(file.type as (typeof ACCEPTED_MIME_TYPES)[number])) {
    throw badRequest("Unsupported file type.", { mimeType: file.type });
  }

  const normalizedName = fileName.toLowerCase();
  const hasAcceptedExtension = ACCEPTED_EXTENSIONS.some((extension) => normalizedName.endsWith(extension));
  if (!hasAcceptedExtension) {
    throw badRequest("Unsupported file extension.", { fileName });
  }
}

export function parseUploadName(value: FormDataEntryValue | null, fallback: string): string {
  const candidate = typeof value === "string" ? value : fallback;
  const name = candidate.trim();
  if (name.length === 0) {
    throw badRequest("Document name is required.");
  }

  if (name.length > MAX_PIPELINE_NAME_LENGTH) {
    throw badRequest("Document name must be 50 characters or fewer.", { maxLength: MAX_PIPELINE_NAME_LENGTH });
  }

  return name;
}

export function parseUploadDocumentTypeHint(value: FormDataEntryValue | null): DocumentType {
  if (value === null || value === "AUTO" || value === "AUTO_DETECT") {
    return "UNKNOWN";
  }

  if (typeof value === "string" && acceptedDocumentTypes.includes(value as (typeof acceptedDocumentTypes)[number])) {
    return value as DocumentType;
  }

  throw badRequest("Unsupported document type.", {
    documentType: typeof value === "string" ? value : "non-string"
  });
}

export function validateUploadDescription(value: FormDataEntryValue | null): string | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw badRequest("Description must be text.");
  }

  const description = value.trim();
  if (description.length > MAX_PIPELINE_DESCRIPTION_LENGTH) {
    throw badRequest("Description must be 500 characters or fewer.", { maxLength: MAX_PIPELINE_DESCRIPTION_LENGTH });
  }

  return description.length > 0 ? description : null;
}

export function parseUploadProjectId(value: FormDataEntryValue | null): string | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw badRequest("Project must be selected from your projects.");
  }

  const projectId = value.trim();
  return projectId.length > 0 ? projectId : null;
}
