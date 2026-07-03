import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { askDocumentQuestion } from "@/lib/services/agent-question-service";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, AskDocumentQuestionResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

const askQuestionRequestSchema = z
  .object({
    question: z.string().trim().min(1, "Question is required.").max(800, "Question must be 800 characters or fewer.")
  })
  .strict();

export async function POST(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<AskDocumentQuestionResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const payload = askQuestionRequestSchema.safeParse(await request.json());
    if (!payload.success) {
      throw badRequest(payload.error.issues[0]?.message ?? "Question is invalid.", payload.error.flatten());
    }

    const user = await requireCurrentUser();
    const response = await askDocumentQuestion({
      documentId: id,
      userId: user.id,
      question: payload.data.question
    });

    revalidateWorkspaceViews(id);

    return NextResponse.json({
      data: response
    });
  } catch (error) {
    logServerError("Document question failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
