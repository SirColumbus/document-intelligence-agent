import { ACCEPTED_MIME_TYPES, MAX_UPLOAD_BYTES } from "@/lib/constants";
import { badRequest } from "@/lib/api-error";

export type UploadFileInput = {
  name: string;
  type: string;
  size: number;
};

export function validateUploadFile(file: UploadFileInput): void {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw badRequest("File must be 20MB or smaller.", { maxBytes: MAX_UPLOAD_BYTES });
  }

  if (!ACCEPTED_MIME_TYPES.includes(file.type as (typeof ACCEPTED_MIME_TYPES)[number])) {
    throw badRequest("Unsupported file type.", { mimeType: file.type });
  }

  if (!file.name.trim()) {
    throw badRequest("File name is required.");
  }
}
