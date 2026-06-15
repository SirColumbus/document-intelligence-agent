import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getOwnedDocument } from "@/lib/services/document-service";
import { toApiError, unauthorized } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: {
    id: string;
  };
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<{ id: string; fileName: string; status: string }> | ReturnType<typeof toApiError>["body"]>> {
  try {
    const { userId } = await auth();
    if (!userId) {
      throw unauthorized();
    }

    const document = await getOwnedDocument(context.params.id, userId);
    return NextResponse.json({
      data: {
        id: document.id,
        fileName: document.fileName,
        status: document.status
      }
    });
  } catch (error) {
    logServerError("Document read failed.", error, { documentId: context.params.id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
