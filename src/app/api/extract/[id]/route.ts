import { NextResponse } from "next/server";
import { recordAuditEvent } from "@/lib/services/audit-service";
import {
  assertDocumentCanStartProcessing,
  createDocumentProcessingRunId,
  failDocumentProcessingStage,
  getOwnedDocument,
  recordDocumentProcessingQueued
} from "@/lib/services/document-service";
import { enqueueDocumentProcessing } from "@/lib/services/processing/document-queue-service";
import { processDocument } from "@/lib/services/processing/document-processing-service";
import { recordQueueFallbackFinished, recordQueueFallbackStarted } from "@/lib/services/processing/queue-health-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { isProductionRuntime, requireDatabaseUrl } from "@/lib/env";
import { AppError, toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, QueueExtractionResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function POST(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<QueueExtractionResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const document = await getOwnedDocument(id, user.id);
    assertDocumentCanStartProcessing(document);
    let queued = true;
    let queueMode: QueueExtractionResponse["queueMode"] = "inngest";
    const processingRunId = createDocumentProcessingRunId();

    await recordDocumentProcessingQueued({
      documentId: document.id,
      processingRunId
    });

    try {
      await enqueueDocumentProcessing({
        documentId: document.id,
        userId: user.id,
        processingRunId
      });
    } catch (queueError) {
      logServerError("Document extraction queue unavailable.", queueError, { documentId: document.id });

      if (isProductionRuntime()) {
        await failDocumentProcessingStage({
          documentId: document.id,
          processingRunId,
          stage: "QUEUED",
          failureReason: "Could not queue extraction. Please try again."
        });
        throw new AppError("Could not queue extraction. Please try again.", "PROCESSING_FAILED", 500);
      }

      const fallback = recordQueueFallbackStarted({
        documentId: document.id,
        route: "document.retry"
      });
      let fallbackStatus: "completed" | "failed" = "failed";
      try {
        const processingResult = await processDocument({
          documentId: document.id,
          userId: user.id,
          processingRunId
        });
        if (processingResult.status !== "EXTRACTED") {
          throw new AppError("Document processing did not complete. Please review the document status and retry.", "PROCESSING_FAILED", 500);
        }
        fallbackStatus = "completed";
      } finally {
        recordQueueFallbackFinished({
          fallback,
          status: fallbackStatus
        });
      }
      queued = false;
      queueMode = "local-direct";
    }

    if (queued) {
      await recordAuditEvent({
        userId: user.id,
        documentId: document.id,
        action: "EXTRACTION_QUEUED",
        metadata: {
          status: document.status,
          queueMode
        }
      });
    }

    revalidateWorkspaceViews(document.id);

    return NextResponse.json({
      data: {
        documentId: document.id,
        queued,
        queueMode
      }
    });
  } catch (error) {
    logServerError("Document extraction queue failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
