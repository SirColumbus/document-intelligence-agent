import { NextResponse } from "next/server";
import { deleteDocument, getOwnedDocument, getOwnedDocumentDetails } from "@/lib/services/document-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { deletePrivateFile } from "@/lib/services/storage-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse, DeleteDocumentResponse, DocumentDetails } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<DocumentDetails> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const document = await getOwnedDocumentDetails(id, user.id);
    return NextResponse.json({
      data: document
    });
  } catch (error) {
    logServerError("Document read failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}

export async function DELETE(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<DeleteDocumentResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const document = await getOwnedDocument(id, user.id);
    await deletePrivateFile(document.storagePath);
    await deleteDocument(document.id);

    await recordAuditEvent({
      userId: user.id,
      action: "DOCUMENT_DELETED",
      metadata: {
        deletedDocumentId: document.id,
        fileName: document.fileName,
        mimeType: document.mimeType,
        sizeBytes: document.sizeBytes
      }
    });

    return NextResponse.json({
      data: {
        documentId: document.id,
        deleted: true
      }
    });
  } catch (error) {
    logServerError("Document delete failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
