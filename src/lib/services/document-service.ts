import type { Document, DocumentStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { AppError, forbidden, notFound } from "@/lib/api-error";

export type CreateDocumentInput = {
  userId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
};

export async function createDocument(input: CreateDocumentInput): Promise<Document> {
  return prisma.document.create({
    data: {
      userId: input.userId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      storagePath: input.storagePath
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

export async function markDocumentProcessing(documentId: string): Promise<Document> {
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
  return prisma.document.update({
    where: { id: documentId },
    data: {
      status: "FAILED",
      failureReason
    }
  });
}
