import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { inngest } from "@/inngest/client";
import { assertDocumentCanStartProcessing, getOwnedDocument } from "@/lib/services/document-service";
import { toApiError, unauthorized } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

type ExtractResponse = {
  documentId: string;
  queued: boolean;
};

export async function POST(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ExtractResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    const { userId } = await auth();
    if (!userId) {
      throw unauthorized();
    }

    const document = await getOwnedDocument(id, userId);
    assertDocumentCanStartProcessing(document);

    await inngest.send({
      name: "document/process.requested",
      data: {
        documentId: document.id,
        userId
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
