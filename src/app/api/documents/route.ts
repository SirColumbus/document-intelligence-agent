import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { listDocumentsForUser } from "@/lib/services/document-service";
import { toApiError, unauthorized } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse, DocumentSummary } from "@/types/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse<ApiSuccessResponse<DocumentSummary[]> | ReturnType<typeof toApiError>["body"]>> {
  try {
    const { userId } = await auth();
    if (!userId) {
      throw unauthorized();
    }

    const documents = await listDocumentsForUser(userId);
    return NextResponse.json({
      data: documents.map((document) => ({
        id: document.id,
        fileName: document.fileName,
        documentType: document.documentType,
        status: document.status,
        uploadDate: document.createdAt.toISOString(),
        artifactCount: document.artifacts.length,
        failureReason: document.failureReason
      }))
    });
  } catch (error) {
    logServerError("Document list failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
