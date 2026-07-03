import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { archiveOwnedProject, updateOwnedProject } from "@/lib/services/project-service";
import { parsePatchProjectPayload } from "@/lib/validation/project";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, ArchiveProjectResponse, UpdateProjectResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function PATCH(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<UpdateProjectResponse | ArchiveProjectResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const payload = parsePatchProjectPayload(await request.json());

    if (payload.action === "archiveProject") {
      const project = await archiveOwnedProject(id, user.id);
      const archivedAt = project.archivedAt ?? new Date();
      revalidateWorkspaceViews();

      return NextResponse.json({
        data: {
          projectId: project.id,
          archived: true,
          archivedAt: archivedAt.toISOString()
        }
      });
    }

    const project = await updateOwnedProject(id, user.id, {
      name: payload.name,
      description: payload.description
    });
    revalidateWorkspaceViews();

    return NextResponse.json({
      data: {
        projectId: project.id,
        name: project.name,
        description: project.description,
        updatedAt: project.updatedAt
      }
    });
  } catch (error) {
    logServerError("Project update failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
