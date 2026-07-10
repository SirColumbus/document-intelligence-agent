import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireAppAdmin } from "@/lib/auth/user-role";
import { requireDatabaseUrl } from "@/lib/env";
import { withTransientDatabaseRetry } from "@/lib/server/database-errors";
import { logServerError } from "@/lib/server/logger";
import { getDocumentChecklistRunTimingSummary } from "@/lib/services/processing/run-timing-service";
import type { ApiSuccessResponse, DocumentChecklistRunTimingResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
    runId: string;
  }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<DocumentChecklistRunTimingResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, runId } = await context.params;

  try {
    requireDatabaseUrl();
    const user = await requireCurrentUser();
    requireAppAdmin(user);
    const timing = await withTransientDatabaseRetry(() => getDocumentChecklistRunTimingSummary({
      userId: user.id,
      documentId: id,
      runId
    }));

    return NextResponse.json({
      data: timing
    });
  } catch (error) {
    logServerError("Document checklist run timing summary failed.", error, { documentId: id, runId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
