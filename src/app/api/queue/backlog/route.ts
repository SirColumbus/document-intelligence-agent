import { NextResponse } from "next/server";
import { toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { withTransientDatabaseRetry } from "@/lib/server/database-errors";
import { logServerError } from "@/lib/server/logger";
import { getQueueBacklogSummary } from "@/lib/services/processing/run-timing-service";
import type { ApiSuccessResponse, QueueBacklogResponse } from "@/types/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse<ApiSuccessResponse<QueueBacklogResponse> | ReturnType<typeof toApiError>["body"]>> {
  try {
    requireDatabaseUrl();
    const user = await requireCurrentUser();
    const backlog = await withTransientDatabaseRetry(() => getQueueBacklogSummary({
      userId: user.id
    }));

    return NextResponse.json({
      data: backlog
    });
  } catch (error) {
    logServerError("Queue backlog summary failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
