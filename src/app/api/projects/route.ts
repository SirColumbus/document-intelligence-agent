import { NextResponse } from "next/server";
import { createProject } from "@/lib/services/project-service";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import { parseCreateProjectPayload } from "@/lib/validation/project";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, CreateProjectResponse } from "@/types/api";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse<ApiSuccessResponse<CreateProjectResponse> | ReturnType<typeof toApiError>["body"]>> {
  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const payload = parseCreateProjectPayload(await request.json());
    const project = await createProject({
      userId: user.id,
      name: payload.name,
      description: payload.description
    });

    revalidateWorkspaceViews();

    return NextResponse.json({
      data: {
        project
      }
    });
  } catch (error) {
    logServerError("Project create failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
