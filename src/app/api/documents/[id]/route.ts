import { NextResponse } from "next/server";
import { z } from "zod";
import {
  archiveOwnedDocument,
  deleteOwnedDocument,
  getOwnedDocumentDetails,
  getOwnedDocumentWorkspaceSummary,
  updateOwnedDocument
} from "@/lib/services/document-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { processStorageCleanupTask } from "@/lib/services/storage-cleanup-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { MAX_PIPELINE_DESCRIPTION_LENGTH, MAX_PIPELINE_NAME_LENGTH } from "@/lib/constants";
import { badRequest, toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type {
  ApiSuccessResponse,
  ArchiveDocumentResponse,
  DeleteDocumentResponse,
  DocumentDetails,
  UpdateDocumentResponse
} from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

const patchDocumentSchema = z.union([
  z.object({
    action: z.union([z.literal("updateDocument"), z.literal("updatePipeline")]),
    displayName: z.string().trim().min(1, "Document name is required.").max(MAX_PIPELINE_NAME_LENGTH, `Document name must be ${MAX_PIPELINE_NAME_LENGTH} characters or fewer.`),
    description: z.string().trim().max(MAX_PIPELINE_DESCRIPTION_LENGTH, `Description must be ${MAX_PIPELINE_DESCRIPTION_LENGTH} characters or fewer.`).nullable().optional()
  }).strict(),
  z.object({
    action: z.union([z.literal("archiveDocument"), z.literal("archivePipeline")])
  }).strict()
]);

function parsePatchPayload(body: unknown): z.infer<typeof patchDocumentSchema> {
  const result = patchDocumentSchema.safeParse(body);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw badRequest(firstIssue?.message ?? "Invalid document update request.");
  }

  return result.data;
}

export async function GET(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<DocumentDetails> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const requestUrl = new URL(request.url);
    const document = requestUrl.searchParams.get("view") === "summary"
      ? await getOwnedDocumentWorkspaceSummary(id, user.id)
      : await getOwnedDocumentDetails(id, user.id);
    return NextResponse.json({
      data: document
    });
  } catch (error) {
    logServerError("Document read failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}

export async function PATCH(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<UpdateDocumentResponse | ArchiveDocumentResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const payload = parsePatchPayload(await request.json());

    if (payload.action === "updateDocument" || payload.action === "updatePipeline") {
      const document = await updateOwnedDocument(id, user.id, {
        displayName: payload.displayName,
        description: payload.description?.trim() ? payload.description.trim() : null
      });
      revalidateWorkspaceViews(document.id);

      return NextResponse.json({
        data: {
          documentId: document.id,
          displayName: document.displayName,
          description: document.description,
          updatedAt: document.updatedAt.toISOString()
        }
      });
    }

    const document = await archiveOwnedDocument(id, user.id);
    const archivedAt = document.archivedAt ?? new Date();
    revalidateWorkspaceViews(document.id);

    return NextResponse.json({
      data: {
        documentId: document.id,
        archived: true,
        archivedAt: archivedAt.toISOString()
      }
    });
  } catch (error) {
    logServerError("Document update failed.", error, { documentId: id });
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
    const document = await deleteOwnedDocument(id, user.id);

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

    if (document.storageCleanupTaskId) {
      try {
        const cleanup = await processStorageCleanupTask(document.storageCleanupTaskId);
        if (cleanup && !cleanup.completed) {
          logServerError("Document storage cleanup deferred for retry.", new Error("Storage cleanup task remains incomplete."), {
            documentId: document.id,
            storageCleanupTaskId: document.storageCleanupTaskId
          });
        }
      } catch (cleanupError) {
        logServerError("Document storage cleanup task failed after database deletion.", cleanupError, {
          documentId: document.id,
          storageCleanupTaskId: document.storageCleanupTaskId
        });
      }
    }

    revalidateWorkspaceViews(document.id);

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
