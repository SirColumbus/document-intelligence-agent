import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { getOwnedChecklistFindingCitations } from "@/lib/services/document-service";
import type { ApiSuccessResponse, ChecklistFindingCitationsResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
    findingId: string;
  }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ChecklistFindingCitationsResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, findingId } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const citations = await getOwnedChecklistFindingCitations({
      documentId: id,
      findingId,
      userId: user.id
    });

    return NextResponse.json({
      data: citations
    });
  } catch (error) {
    logServerError("Checklist finding citations read failed.", error, { documentId: id, findingId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
