import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { getQueueHealthStatus } from "@/lib/services/processing/queue-health-service";
import { toApiError } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse, QueueHealthResponse } from "@/types/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse<ApiSuccessResponse<QueueHealthResponse> | ReturnType<typeof toApiError>["body"]>> {
  try {
    await requireCurrentUser();

    return NextResponse.json({
      data: getQueueHealthStatus()
    });
  } catch (error) {
    logServerError("Queue health check failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
