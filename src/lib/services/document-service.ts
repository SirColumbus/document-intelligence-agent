import type { Document, DocumentStatus, Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/server/prisma";
import { AppError, forbidden, notFound } from "@/lib/api-error";
import type { DocumentDetails, DocumentSummary } from "@/types/api";

export type CreateDocumentInput = {
  userId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  documentType?: Document["documentType"];
};

export async function createDocument(input: CreateDocumentInput): Promise<Document> {
  const prisma = getPrisma();

  return prisma.document.create({
    data: {
      userId: input.userId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      storagePath: input.storagePath,
      documentType: input.documentType ?? "UNKNOWN"
    }
  });
}

export function assertDocumentOwnership(document: Pick<Document, "userId">, userId: string): void {
  if (document.userId !== userId) {
    throw forbidden();
  }
}

export function canStartProcessing(status: DocumentStatus): boolean {
  return status === "PENDING" || status === "FAILED";
}

export function assertDocumentCanStartProcessing(document: Pick<Document, "status">): void {
  if (!canStartProcessing(document.status)) {
    throw new AppError("This document has already started processing.", "CONFLICT", 409);
  }
}

export async function getOwnedDocument(documentId: string, userId: string): Promise<Document> {
  const prisma = getPrisma();

  const document = await prisma.document.findUnique({
    where: { id: documentId }
  });

  if (!document) {
    throw notFound("Document");
  }

  assertDocumentOwnership(document, userId);

  return document;
}

export async function listDocumentsForUser(userId: string): Promise<
  Prisma.DocumentGetPayload<{
    include: { artifacts: { select: { id: true } } };
  }>[]
> {
  const prisma = getPrisma();

  return prisma.document.findMany({
    where: { userId },
    include: {
      artifacts: {
        select: { id: true }
      }
    },
    orderBy: { createdAt: "desc" }
  });
}

export function toDocumentSummary(
  document: Prisma.DocumentGetPayload<{
    include: { artifacts: { select: { id: true } } };
  }>
): DocumentSummary {
  return {
    id: document.id,
    fileName: document.fileName,
    documentType: document.documentType,
    status: document.status,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    artifactCount: document.artifacts.length,
    failureReason: document.failureReason
  };
}

export async function getOwnedDocumentDetails(documentId: string, userId: string): Promise<DocumentDetails> {
  const prisma = getPrisma();

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    include: {
      extraction: true,
      artifacts: {
        select: {
          id: true,
          type: true,
          currentVersionId: true
        },
        orderBy: { createdAt: "asc" }
      }
    }
  });

  if (!document) {
    throw notFound("Document");
  }

  assertDocumentOwnership(document, userId);

  return {
    id: document.id,
    fileName: document.fileName,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    documentType: document.documentType,
    status: document.status,
    uploadDate: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    rawText: document.rawText,
    pageCount: document.pageCount,
    failureReason: document.failureReason,
    extraction: document.extraction
      ? {
          type: document.extraction.type,
          fields: document.extraction.fields,
          confidence: document.extraction.confidence,
          updatedAt: document.extraction.updatedAt.toISOString()
        }
      : null,
    artifacts: document.artifacts
  };
}

export async function deleteDocument(documentId: string): Promise<void> {
  const prisma = getPrisma();

  await prisma.document.delete({
    where: { id: documentId }
  });
}

export async function markDocumentProcessing(documentId: string): Promise<Document> {
  const prisma = getPrisma();

  return prisma.document.update({
    where: { id: documentId },
    data: {
      status: "PROCESSING",
      failureReason: null
    }
  });
}

export async function markDocumentExtracted(input: {
  documentId: string;
  rawText: string;
  documentType: Document["documentType"];
  pageCount: number | null;
}): Promise<Document> {
  const prisma = getPrisma();

  return prisma.document.update({
    where: { id: input.documentId },
    data: {
      status: "EXTRACTED",
      documentType: input.documentType,
      rawText: input.rawText,
      pageCount: input.pageCount
    }
  });
}

export async function markDocumentFailed(documentId: string, failureReason: string): Promise<Document> {
  const prisma = getPrisma();

  return prisma.document.update({
    where: { id: documentId },
    data: {
      status: "FAILED",
      failureReason
    }
  });
}
