import { NextResponse } from "next/server";
import { listDocumentsForUser, toDocumentSummary } from "@/lib/services/document-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse, DocumentSummary } from "@/types/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse<ApiSuccessResponse<DocumentSummary[]> | ReturnType<typeof toApiError>["body"]>> {
  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const documents = await listDocumentsForUser(user.id);
    return NextResponse.json({
      data: documents.map(toDocumentSummary)
    });
  } catch (error) {
    logServerError("Document list failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
