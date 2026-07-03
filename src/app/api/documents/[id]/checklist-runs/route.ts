import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { failUnqueuedChecklistRun, startDocumentChecklistRun } from "@/lib/services/checklist-service";
import { CHECKLIST_QUEUE_FAILURE_REASON, enqueueChecklistRun } from "@/lib/services/processing/checklist-queue-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, RunDocumentChecklistResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

const checklistRunRequestSchema = z.object({}).strict();
const SLOW_CHECKLIST_RUN_START_LOG_MS = 2_000;

async function parseChecklistRunRequest(request: Request): Promise<void> {
  if (request.body === null || (typeof request.text !== "function" && typeof request.json !== "function")) {
    return;
  }

  let body: unknown;
  if (typeof request.text === "function") {
    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      throw badRequest("Checklist run request body must be valid JSON.");
    }

    if (rawBody.trim() === "") {
      return;
    }

    try {
      body = JSON.parse(rawBody) as unknown;
    } catch {
      throw badRequest("Checklist run request body must be valid JSON.");
    }
  } else {
    try {
      body = await request.json();
    } catch {
      throw badRequest("Checklist run request body must be valid JSON.");
    }
  }

  const payload = checklistRunRequestSchema.safeParse(body);
  if (!payload.success) {
    throw badRequest(payload.error.issues[0]?.message ?? "Checklist run request is invalid.", payload.error.flatten());
  }
}

export async function POST(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<RunDocumentChecklistResponse> | ReturnType<typeof toApiError>["body"]>> {
  const requestStartedAt = Date.now();
  const { id } = await context.params;

  try {
    requireDatabaseUrl();
    await parseChecklistRunRequest(request);

    const user = await requireCurrentUser();
    const checklistStartStartedAt = Date.now();
    const result = await startDocumentChecklistRun({
      documentId: id,
      userId: user.id
    });
    const checklistStartDurationMs = Date.now() - checklistStartStartedAt;

    let queueDurationMs = 0;
    try {
      const queueStartedAt = Date.now();
      await enqueueChecklistRun({
        documentId: id,
        runId: result.run.id,
        userId: user.id
      });
      queueDurationMs = Date.now() - queueStartedAt;
    } catch (queueError) {
      logServerError("Checklist run queue unavailable.", queueError, { documentId: id, runId: result.run.id });
      if (!result.reused) {
        try {
          await failUnqueuedChecklistRun({
            runId: result.run.id,
            userId: user.id,
            reason: CHECKLIST_QUEUE_FAILURE_REASON
          });
        } catch (cleanupError) {
          logServerError("Could not mark unqueued checklist run failed.", cleanupError, { documentId: id, runId: result.run.id });
        }
      }
      throw new AppError(CHECKLIST_QUEUE_FAILURE_REASON, "PROCESSING_FAILED", 500);
    }

    revalidateWorkspaceViews(id);
    const totalDurationMs = Date.now() - requestStartedAt;
    if (totalDurationMs >= SLOW_CHECKLIST_RUN_START_LOG_MS) {
      logServerInfo("Checklist run request completed slowly.", {
        documentId: id,
        runId: result.run.id,
        reused: result.reused,
        checklistStartDurationMs,
        queueDurationMs,
        totalDurationMs
      });
    }

    return NextResponse.json({
      data: {
        documentId: id,
        queued: true,
        reused: result.reused,
        run: result.run
      }
    });
  } catch (error) {
    logServerError("Document checklist run failed.", error, { documentId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
