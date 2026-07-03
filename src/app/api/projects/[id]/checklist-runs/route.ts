import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { withTransientDatabaseRetry } from "@/lib/server/database-errors";
import { failUnqueuedProjectChecklistRun, listProjectChecklistRunsForProject, startProjectChecklistRun } from "@/lib/services/checklist-service";
import { CHECKLIST_QUEUE_FAILURE_REASON, enqueueProjectChecklistRun } from "@/lib/services/processing/checklist-queue-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ApiSuccessResponse, ProjectChecklistRunListResponse, RunProjectChecklistResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

const projectChecklistRunRequestSchema = z.object({}).strict();
const SLOW_PROJECT_CHECKLIST_RUN_START_LOG_MS = 2_000;
const PROJECT_CHECKLIST_RUN_HISTORY_TAKE = 5;

async function parseProjectChecklistRunRequest(request: Request): Promise<void> {
  if (request.body === null || (typeof request.text !== "function" && typeof request.json !== "function")) {
    return;
  }

  let body: unknown;
  if (typeof request.text === "function") {
    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      throw badRequest("Project checklist run request body must be valid JSON.");
    }

    if (rawBody.trim() === "") {
      return;
    }

    try {
      body = JSON.parse(rawBody) as unknown;
    } catch {
      throw badRequest("Project checklist run request body must be valid JSON.");
    }
  } else {
    try {
      body = await request.json();
    } catch {
      throw badRequest("Project checklist run request body must be valid JSON.");
    }
  }

  const payload = projectChecklistRunRequestSchema.safeParse(body);
  if (!payload.success) {
    throw badRequest(payload.error.issues[0]?.message ?? "Project checklist run request is invalid.", payload.error.flatten());
  }
}

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ProjectChecklistRunListResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const runs = await withTransientDatabaseRetry(() => listProjectChecklistRunsForProject({
      projectId: id,
      userId: user.id
    }, PROJECT_CHECKLIST_RUN_HISTORY_TAKE));

    return NextResponse.json({
      data: {
        projectId: id,
        runs
      }
    });
  } catch (error) {
    logServerError("Project checklist run history failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}

export async function POST(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<RunProjectChecklistResponse> | ReturnType<typeof toApiError>["body"]>> {
  const requestStartedAt = Date.now();
  const { id } = await context.params;

  try {
    requireDatabaseUrl();
    await parseProjectChecklistRunRequest(request);

    const user = await requireCurrentUser();
    const checklistStartStartedAt = Date.now();
    const result = await withTransientDatabaseRetry(() => startProjectChecklistRun({
      projectId: id,
      userId: user.id
    }));
    const checklistStartDurationMs = Date.now() - checklistStartStartedAt;

    let queueDurationMs = 0;
    try {
      const queueStartedAt = Date.now();
      await enqueueProjectChecklistRun({
        projectId: id,
        runId: result.run.id,
        userId: user.id
      });
      queueDurationMs = Date.now() - queueStartedAt;
    } catch (queueError) {
      logServerError("Project checklist run queue unavailable.", queueError, { projectId: id, runId: result.run.id });
      if (!result.reused) {
        try {
          await failUnqueuedProjectChecklistRun({
            runId: result.run.id,
            userId: user.id,
            reason: CHECKLIST_QUEUE_FAILURE_REASON
          });
        } catch (cleanupError) {
          logServerError("Could not mark unqueued project checklist run failed.", cleanupError, { projectId: id, runId: result.run.id });
        }
      }
      throw new AppError(CHECKLIST_QUEUE_FAILURE_REASON, "PROCESSING_FAILED", 500);
    }

    revalidateWorkspaceViews();
    const totalDurationMs = Date.now() - requestStartedAt;
    if (totalDurationMs >= SLOW_PROJECT_CHECKLIST_RUN_START_LOG_MS) {
      logServerInfo("Project checklist run request completed slowly.", {
        projectId: id,
        runId: result.run.id,
        reused: result.reused,
        checklistStartDurationMs,
        queueDurationMs,
        totalDurationMs
      });
    }

    return NextResponse.json({
      data: {
        projectId: id,
        queued: true,
        reused: result.reused,
        run: result.run
      }
    });
  } catch (error) {
    logServerError("Project checklist run failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
