import { getPrisma } from "@/lib/server/prisma";
import { AppError } from "@/lib/api-error";
import { recordAuditEvent } from "@/lib/services/audit-service";
import {
  getOwnedDocument,
  markDocumentExtracted,
  markDocumentFailed,
  markDocumentProcessing
} from "@/lib/services/document-service";
import { extractRawText } from "@/lib/services/ocr-service";
import { extractStructuredFields } from "@/lib/services/extraction-service";
import { logServerError } from "@/lib/server/logger";

export type ProcessDocumentInput = {
  documentId: string;
  userId: string;
};

export type ProcessDocumentResult = {
  documentId: string;
  status: "EXTRACTED" | "FAILED";
};

function getFailureReason(error: unknown): string {
  if (error instanceof AppError && error.message.trim().length > 0) {
    return error.message;
  }

  return "Document processing failed. Please try again.";
}

export async function processDocument(input: ProcessDocumentInput): Promise<ProcessDocumentResult> {
  try {
    const prisma = getPrisma();

    const document = await getOwnedDocument(input.documentId, input.userId);
    await markDocumentProcessing(document.id);
    await recordAuditEvent({
      userId: input.userId,
      documentId: document.id,
      action: "EXTRACTION_STARTED",
      metadata: {
        previousStatus: document.status
      }
    });

    const ocrResult = await extractRawText({
      storagePath: document.storagePath,
      mimeType: document.mimeType
    });

    const extraction = await extractStructuredFields(ocrResult.rawText);
    const documentType = document.documentType === "UNKNOWN" ? extraction.documentType : document.documentType;

    await prisma.extraction.upsert({
      where: { documentId: document.id },
      update: {
        type: documentType,
        fields: extraction.fields,
        confidence: extraction.confidence
      },
      create: {
        documentId: document.id,
        type: documentType,
        fields: extraction.fields,
        confidence: extraction.confidence
      }
    });

    await markDocumentExtracted({
      documentId: document.id,
      rawText: ocrResult.rawText,
      documentType,
      pageCount: ocrResult.pageCount
    });
    await recordAuditEvent({
      userId: input.userId,
      documentId: document.id,
      action: "EXTRACTION_COMPLETED",
      metadata: {
        documentType,
        confidence: extraction.confidence,
        pageCount: ocrResult.pageCount
      }
    });

    return {
      documentId: document.id,
      status: "EXTRACTED"
    };
  } catch (error) {
    const failureReason = getFailureReason(error);
    logServerError("Document processing failed.", error, { documentId: input.documentId });
    try {
      await markDocumentFailed(input.documentId, failureReason);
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
}
