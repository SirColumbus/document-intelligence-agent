import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  MAX_PIPELINE_DESCRIPTION_LENGTH,
  MAX_PIPELINE_NAME_LENGTH,
  MAX_UPLOAD_BYTES,
  UPLOAD_DOCUMENT_TYPE_VALUES
} from "@/lib/constants";
import type { UploadDocumentTypeValue } from "@/lib/constants";

export type ClientUploadFileInput = {
  name: string;
  size: number;
  type: string;
};

export type UploadFormValidationInput = {
  file: ClientUploadFileInput | null;
  name: string;
  documentType: string;
  description: string;
};

export type UploadFormValidationErrors = Partial<Record<"file" | "name" | "documentType" | "description", string>>;

export function isUploadDocumentTypeValue(value: string): value is UploadDocumentTypeValue {
  return UPLOAD_DOCUMENT_TYPE_VALUES.includes(value as UploadDocumentTypeValue);
}

export function validateClientUploadFile(file: ClientUploadFileInput): string | null {
  if (file.size > MAX_UPLOAD_BYTES) {
    return "File must be 20MB or smaller.";
  }

  const normalizedName = file.name.trim().toLowerCase();
  const hasAcceptedExtension = ACCEPTED_EXTENSIONS.some((extension) => normalizedName.endsWith(extension));
  const hasAcceptedMimeType =
    file.type.length === 0 || ACCEPTED_MIME_TYPES.includes(file.type as (typeof ACCEPTED_MIME_TYPES)[number]);
  if (!hasAcceptedExtension || !hasAcceptedMimeType) {
    return "Upload a PDF, PNG, JPG, JPEG, TIFF, or DOCX file.";
  }

  return null;
}

export function validateUploadFormBeforeSubmit(input: UploadFormValidationInput): UploadFormValidationErrors {
  const errors: UploadFormValidationErrors = {};

  if (!input.file) {
    errors.file = "A document file is required.";
  } else {
    const fileError = validateClientUploadFile(input.file);
    if (fileError) {
      errors.file = fileError;
    }
  }

  if (input.name.length === 0) {
    errors.name = "Document name is required.";
  } else if (input.name.length > MAX_PIPELINE_NAME_LENGTH) {
    errors.name = `Document name must be ${MAX_PIPELINE_NAME_LENGTH} characters or fewer.`;
  }

  if (!isUploadDocumentTypeValue(input.documentType)) {
    errors.documentType = "Choose a valid document type.";
  }

  if (input.description.length > MAX_PIPELINE_DESCRIPTION_LENGTH) {
    errors.description = `Description must be ${MAX_PIPELINE_DESCRIPTION_LENGTH} characters or fewer.`;
  }

  return errors;
}

export function hasUploadFormValidationErrors(errors: UploadFormValidationErrors): boolean {
  return Object.keys(errors).length > 0;
}
