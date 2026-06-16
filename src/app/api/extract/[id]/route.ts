import { NextResponse } from "next/server";
import { inngest } from "@/inngest/client";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { assertDocumentCanStartProcessing, getOwnedDocument } from "@/lib/services/document-service";
import { processDocument } from "@/lib/services/processing/document-processing-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { isProductionRuntime, requireDatabaseUrl } from "@/lib/env";
import { AppError, toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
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

    try {
      await inngest.send({
        name: "document/process.requested",
        data: {
          documentId: document.id,
          userId: user.id
        }
      });
    } catch (queueError) {
      logServerError("Document extraction queue unavailable.", queueError, { documentId: document.id });

      if (isProductionRuntime()) {
        throw new AppError("Could not queue extraction. Please try again.", "PROCESSING_FAILED", 500);
      }

      await processDocument({
        documentId: document.id,
        userId: user.id
      });
    }

    await recordAuditEvent({
      userId: user.id,
      documentId: document.id,
      action: "EXTRACTION_QUEUED",
      metadata: {
        status: document.status
      }
    });

    return NextResponse.json({
      data: {
        documentId: document.id,
        queued: true
      }
    });
  } catch (error) {
    logServerError("Document extraction queue failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
