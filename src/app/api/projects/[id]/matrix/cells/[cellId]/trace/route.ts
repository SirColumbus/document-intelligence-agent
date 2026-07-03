import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { getProjectMatrixCellTrace } from "@/lib/services/checklist-service";
import type { ApiSuccessResponse, ProjectMatrixCellTraceResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
    cellId: string;
  }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ProjectMatrixCellTraceResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, cellId } = await context.params;

  try {
    requireDatabaseUrl();
    const user = await requireCurrentUser();
    const trace = await getProjectMatrixCellTrace({
      projectId: id,
      cellId,
      userId: user.id
    });

    return NextResponse.json({
      data: {
        projectId: id,
        cellId,
        trace
      }
    });
  } catch (error) {
    logServerError("Project matrix cell trace lookup failed.", error, { projectId: id, cellId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
