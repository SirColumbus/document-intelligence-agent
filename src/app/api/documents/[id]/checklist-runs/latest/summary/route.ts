import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { getOwnedLatestChecklistRunSummary } from "@/lib/services/document-service";
import type { ApiSuccessResponse, LatestChecklistRunSummaryResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<LatestChecklistRunSummaryResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const summary = await getOwnedLatestChecklistRunSummary(id, user.id);

    return NextResponse.json({
      data: summary
    });
  } catch (error) {
    logServerError("Latest checklist run summary read failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
