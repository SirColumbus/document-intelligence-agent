import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { getOwnedLatestChecklistRunWorkspace } from "@/lib/services/document-service";
import type { ApiSuccessResponse, LatestChecklistRunWorkspaceResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

const workspaceQuerySchema = z.object({
  take: z.coerce.number().int().min(1).max(100).optional()
});

export async function GET(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<LatestChecklistRunWorkspaceResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const requestUrl = new URL(request.url);
    const parsedQuery = workspaceQuerySchema.safeParse({
      take: requestUrl.searchParams.get("take") ?? undefined
    });
    if (!parsedQuery.success) {
      throw badRequest(parsedQuery.error.issues[0]?.message ?? "Checklist workspace query is invalid.", parsedQuery.error.flatten());
    }

    const user = await requireCurrentUser();
    const workspace = await getOwnedLatestChecklistRunWorkspace({
      documentId: id,
      userId: user.id,
      take: parsedQuery.data.take
    });

    return NextResponse.json({
      data: workspace
    });
  } catch (error) {
    logServerError("Latest checklist workspace read failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
