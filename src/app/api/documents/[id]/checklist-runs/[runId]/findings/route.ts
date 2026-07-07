import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { listOwnedChecklistRunFindings } from "@/lib/services/document-service";
import type { ApiSuccessResponse, ChecklistFindingListResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
    runId: string;
  }>;
};

const findingListQuerySchema = z.object({
  cursor: z.string().trim().min(1).nullable().optional(),
  take: z.coerce.number().int().min(1).max(100).optional()
});

export async function GET(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ChecklistFindingListResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, runId } = await context.params;

  try {
    requireDatabaseUrl();

    const requestUrl = new URL(request.url);
    const parsedQuery = findingListQuerySchema.safeParse({
      cursor: requestUrl.searchParams.get("cursor"),
      take: requestUrl.searchParams.get("take") ?? undefined
    });
    if (!parsedQuery.success) {
      throw badRequest(parsedQuery.error.issues[0]?.message ?? "Finding list query is invalid.", parsedQuery.error.flatten());
    }

    const user = await requireCurrentUser();
    const findings = await listOwnedChecklistRunFindings({
      documentId: id,
      runId,
      userId: user.id,
      cursor: parsedQuery.data.cursor ?? null,
      take: parsedQuery.data.take
    });

    return NextResponse.json({
      data: findings
    });
  } catch (error) {
    logServerError("Checklist run findings read failed.", error, { documentId: id, runId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
