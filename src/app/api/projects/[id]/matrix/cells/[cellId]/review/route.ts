import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { updateProjectMatrixCellReview } from "@/lib/services/checklist-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, UpdateProjectMatrixCellReviewResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
    cellId: string;
  }>;
};

const reviewPayloadSchema = z.object({
  reviewerStatus: z.enum(["APPROVED", "REJECTED", "NEEDS_REVIEW"]),
  reviewerNote: z.string().trim().max(1_000, "Reviewer note must be 1,000 characters or fewer.").nullable().optional()
}).strict();

type ReviewPayload = z.infer<typeof reviewPayloadSchema>;

async function parseReviewPayload(request: Request): Promise<ReviewPayload> {
  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    throw badRequest("Project matrix review request body must be valid JSON.");
  }

  const parsedPayload = reviewPayloadSchema.safeParse(payload);
  if (!parsedPayload.success) {
    throw badRequest(parsedPayload.error.issues[0]?.message ?? "Project matrix review payload is invalid.", parsedPayload.error.flatten());
  }

  return parsedPayload.data;
}

export async function PATCH(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<UpdateProjectMatrixCellReviewResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, cellId } = await context.params;

  try {
    requireDatabaseUrl();
    const payload = await parseReviewPayload(request);
    const user = await requireCurrentUser();

    const cell = await updateProjectMatrixCellReview({
      projectId: id,
      cellId,
      userId: user.id,
      reviewerStatus: payload.reviewerStatus,
      reviewerNote: payload.reviewerNote ?? null
    });

    revalidateWorkspaceViews();

    return NextResponse.json({
      data: {
        projectId: id,
        cell
      }
    });
  } catch (error) {
    logServerError("Project matrix cell review failed.", error, { projectId: id, cellId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
