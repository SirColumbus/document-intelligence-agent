import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { getProjectMatrixCellEvidence } from "@/lib/services/checklist-service";
import type { ApiSuccessResponse, ProjectMatrixCellEvidenceResponse } from "@/types/api";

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
): Promise<NextResponse<ApiSuccessResponse<ProjectMatrixCellEvidenceResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, cellId } = await context.params;

  try {
    requireDatabaseUrl();
    const user = await requireCurrentUser();
    const evidence = await getProjectMatrixCellEvidence({
      projectId: id,
      cellId,
      userId: user.id
    });

    return NextResponse.json({
      data: evidence
    });
  } catch (error) {
    logServerError("Project matrix cell evidence lookup failed.", error, { projectId: id, cellId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
