import { prisma } from "@/lib/server/prisma";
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
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return "Document processing failed. Please try again.";
}

export async function processDocument(input: ProcessDocumentInput): Promise<ProcessDocumentResult> {
  try {
    const document = await getOwnedDocument(input.documentId, input.userId);
    await markDocumentProcessing(document.id);

    const ocrResult = await extractRawText({
      storagePath: document.storagePath,
      mimeType: document.mimeType
    });

    const extraction = await extractStructuredFields(ocrResult.rawText);

    await prisma.extraction.upsert({
      where: { documentId: document.id },
      update: {
        type: extraction.documentType,
        fields: extraction.fields,
        confidence: extraction.confidence
      },
      create: {
        documentId: document.id,
        type: extraction.documentType,
        fields: extraction.fields,
        confidence: extraction.confidence
      }
    });

    await markDocumentExtracted({
      documentId: document.id,
      rawText: ocrResult.rawText,
      documentType: extraction.documentType,
      pageCount: ocrResult.pageCount
    });

    return {
      documentId: document.id,
      status: "EXTRACTED"
    };
  } catch (error) {
    const failureReason = getFailureReason(error);
    logServerError("Document processing failed.", error, { documentId: input.documentId });
    await markDocumentFailed(input.documentId, failureReason);

    return {
      documentId: input.documentId,
      status: "FAILED"
    };
  }
}
