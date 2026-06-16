import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/server/prisma";
import { validateUploadFile } from "@/lib/validation/upload";
import { createDocument, markDocumentFailed } from "@/lib/services/document-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { storePrivateFile } from "@/lib/services/storage-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl, requireSupabaseStorageConfig } from "@/lib/env";
import { badRequest, toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import { MAX_PIPELINE_NAME_LENGTH } from "@/lib/constants";
import type { ApiSuccessResponse, UploadDocumentResponse } from "@/types/api";
import type { DocumentType } from "@prisma/client";

export const dynamic = "force-dynamic";

const acceptedDocumentTypes = ["CONTRACT", "INVOICE", "REPORT", "FINANCIAL_STATEMENT"] as const satisfies readonly DocumentType[];

function parsePipelineName(value: FormDataEntryValue | null, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const name = value.trim();
  if (name.length === 0) {
    throw badRequest("Pipeline name is required.");
  }

  if (name.length > MAX_PIPELINE_NAME_LENGTH) {
    throw badRequest("Pipeline name must be 50 characters or fewer.", { maxLength: MAX_PIPELINE_NAME_LENGTH });
  }

  return name;
}

function parseDocumentType(value: FormDataEntryValue | null): DocumentType {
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

export async function POST(request: Request): Promise<NextResponse<ApiSuccessResponse<UploadDocumentResponse> | ReturnType<typeof toApiError>["body"]>> {
  let pendingDocumentId: string | null = null;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    requireSupabaseStorageConfig();

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw badRequest("A document file is required.");
    }

    validateUploadFile(file);
    const pipelineName = parsePipelineName(formData.get("pipelineName"), file.name);
    const documentType = parseDocumentType(formData.get("documentType"));
    const prisma = getPrisma();

    const placeholderDocument = await createDocument({
      userId: user.id,
      fileName: pipelineName,
      mimeType: file.type,
      sizeBytes: file.size,
      storagePath: "pending",
      documentType
    });
    pendingDocumentId = placeholderDocument.id;

    const storagePath = await storePrivateFile({
      userId: user.id,
      documentId: placeholderDocument.id,
      fileName: file.name,
      file
    });

    const document = await prisma.document.update({
      where: { id: placeholderDocument.id },
      data: { storagePath }
    });

    await recordAuditEvent({
      userId: user.id,
      documentId: document.id,
      action: "DOCUMENT_UPLOADED",
      metadata: {
        fileName: document.fileName,
        mimeType: document.mimeType,
        sizeBytes: document.sizeBytes
      }
    });

    return NextResponse.json({
      data: {
        documentId: document.id,
        status: document.status
      }
    });
  } catch (error) {
    if (pendingDocumentId) {
      try {
        await markDocumentFailed(pendingDocumentId, "File upload failed. Please try again.");
      } catch (statusError) {
        logServerError("Could not mark failed upload document.", statusError, { documentId: pendingDocumentId });
      }
    }

    logServerError("Document upload failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
