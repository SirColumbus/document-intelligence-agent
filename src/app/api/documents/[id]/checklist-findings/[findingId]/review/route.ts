import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { updateChecklistFindingReview } from "@/lib/services/checklist-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, UpdateChecklistFindingReviewResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
    findingId: string;
  }>;
};

const reviewRequestSchema = z
  .object({
    reviewerStatus: z.enum(["APPROVED", "REJECTED", "NEEDS_REVIEW"]),
    reviewerNote: z.string().trim().max(1_000, "Reviewer note must be 1,000 characters or fewer.").nullable().optional()
  })
  .strict();

export async function PATCH(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<UpdateChecklistFindingReviewResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id, findingId } = await context.params;

  try {
    requireDatabaseUrl();

    const payload = reviewRequestSchema.safeParse(await request.json());
    if (!payload.success) {
      throw badRequest(payload.error.issues[0]?.message ?? "Reviewer decision is invalid.", payload.error.flatten());
    }

    const user = await requireCurrentUser();
    const finding = await updateChecklistFindingReview({
      documentId: id,
      findingId,
      userId: user.id,
      reviewerStatus: payload.data.reviewerStatus,
      reviewerNote: payload.data.reviewerNote ?? null
    });

    revalidateWorkspaceViews(id);

    return NextResponse.json({
      data: {
        documentId: id,
        finding
      }
    });
  } catch (error) {
    logServerError("Checklist finding review failed.", error, { documentId: id, findingId });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
