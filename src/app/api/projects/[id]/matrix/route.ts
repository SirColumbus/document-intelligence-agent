import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { getProjectMatrixData } from "@/lib/services/checklist-service";
import type { ApiSuccessResponse, ProjectMatrixResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ProjectMatrixResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();
    const user = await requireCurrentUser();
    const matrix = await getProjectMatrixData({
      projectId: id,
      userId: user.id
    });

    return NextResponse.json({
      data: {
        projectId: id,
        matrix
      }
    });
  } catch (error) {
    logServerError("Project matrix lookup failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
