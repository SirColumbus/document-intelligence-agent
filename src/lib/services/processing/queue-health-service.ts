import { getActiveInngestFunctionRegistrations } from "@/inngest/registry";
import { isProductionRuntime } from "@/lib/env";
import { logServerInfo } from "@/lib/server/logger";
import type { QueueHealthResponse, QueueRecentFallback } from "@/types/api";

type QueueFallbackRoute = QueueRecentFallback["route"];

type RecordQueueFallbackInput = {
  documentId: string;
  route: QueueFallbackRoute;
};

export type QueueFallbackHandle = RecordQueueFallbackInput & {
  sequence: number;
  startedAt: string;
};

type ActiveQueueFallback = QueueRecentFallback & {
  sequence: number;
};

type FinishQueueFallbackInput = {
  fallback: QueueFallbackHandle;
  status: Extract<QueueRecentFallback["status"], "completed" | "failed">;
};

let recentFallback: QueueRecentFallback | null = null;
let nextFallbackSequence = 0;
const activeFallbacks = new Map<number, ActiveQueueFallback>();

function runtimeMode(): QueueHealthResponse["runtimeMode"] {
  return isProductionRuntime() ? "production" : "non-production";
}

function buildStatus(input: {
  directLocalFallbackEnabled: boolean;
  recentFallback: QueueRecentFallback | null;
}): QueueHealthResponse["status"] {
  if (input.recentFallback) {
    return "fallback-observed";
  }

  return input.directLocalFallbackEnabled ? "fallback-enabled" : "strict";
}

function buildMessage(input: {
  directLocalFallbackEnabled: boolean;
  recentFallback: QueueRecentFallback | null;
}): string {
  if (input.recentFallback?.status === "running") {
    return "A local direct processing fallback is running; the affected work may not appear in the Inngest event list.";
  }

  if (input.recentFallback) {
    return "This server process observed local direct fallback; affected work may not appear in the Inngest event list.";
  }

  if (input.directLocalFallbackEnabled) {
    return "Non-production retry fallback is enabled; if Inngest send fails, retry processing can run locally and will not appear as a queued event.";
  }

  return "Production queueing is strict; Inngest send failures fail the request instead of running work locally.";
}

function toRecentFallback(fallback: ActiveQueueFallback): QueueRecentFallback {
  return {
    route: fallback.route,
    status: fallback.status,
    reason: fallback.reason,
    startedAt: fallback.startedAt,
    completedAt: fallback.completedAt
  };
}

function getNewestActiveFallback(): ActiveQueueFallback | null {
  let newestFallback: ActiveQueueFallback | null = null;

  for (const fallback of activeFallbacks.values()) {
    if (!newestFallback || fallback.sequence > newestFallback.sequence) {
      newestFallback = fallback;
    }
  }

  return newestFallback;
}

export function recordQueueFallbackStarted(input: RecordQueueFallbackInput): QueueFallbackHandle {
  const sequence = nextFallbackSequence;
  nextFallbackSequence += 1;

  const fallback: ActiveQueueFallback = {
    sequence,
    route: input.route,
    status: "running",
    reason: "inngest-send-failed",
    startedAt: new Date().toISOString(),
    completedAt: null
  };

  activeFallbacks.set(sequence, fallback);
  recentFallback = toRecentFallback(fallback);

  logServerInfo("Direct local queue fallback started.", {
    documentId: input.documentId,
    route: input.route,
    queueMode: "local-direct",
    fallbackReason: "inngest-send-failed"
  });

  return {
    documentId: input.documentId,
    route: input.route,
    sequence,
    startedAt: fallback.startedAt
  };
}

export function recordQueueFallbackFinished(input: FinishQueueFallbackInput): void {
  const completedAt = new Date().toISOString();
  activeFallbacks.delete(input.fallback.sequence);

  const newestActiveFallback = getNewestActiveFallback();
  if (newestActiveFallback) {
    recentFallback = toRecentFallback(newestActiveFallback);
  } else {
    recentFallback = {
      route: input.fallback.route,
      status: input.status,
      reason: "inngest-send-failed",
      startedAt: input.fallback.startedAt,
      completedAt
    };
  }

  logServerInfo("Direct local queue fallback finished.", {
    documentId: input.fallback.documentId,
    route: input.fallback.route,
    queueMode: "local-direct",
    fallbackReason: "inngest-send-failed",
    status: input.status,
    activeFallbacks: activeFallbacks.size
  });
}

export function getQueueHealthStatus(): QueueHealthResponse {
  const mode = runtimeMode();
  const directLocalFallbackEnabled = mode === "non-production";
  const scheduledFunctionsEnabled = mode === "production";

  return {
    runtimeMode: mode,
    provider: "inngest",
    servePath: "/api/inngest",
    registeredFunctions: getActiveInngestFunctionRegistrations({ scheduledFunctionsEnabled }).map((registration) => ({
      id: registration.id,
      trigger: registration.trigger
    })),
    directLocalFallbackEnabled,
    fallbackBehaviors: [
      {
        operation: "document.upload",
        queueFailureBehavior: "fail"
      },
      {
        operation: "document.retry",
        queueFailureBehavior: directLocalFallbackEnabled ? "local-direct" : "fail"
      },
      {
        operation: "document.embedding-indexing",
        queueFailureBehavior: "fail"
      },
      {
        operation: "document.metadata-extraction",
        queueFailureBehavior: "fail"
      },
      {
        operation: "checklist.run",
        queueFailureBehavior: "fail"
      },
      {
        operation: "project-checklist.run",
        queueFailureBehavior: "fail"
      }
    ],
    recentFallback: recentFallback ? { ...recentFallback } : null,
    status: buildStatus({
      directLocalFallbackEnabled,
      recentFallback
    }),
    message: buildMessage({
      directLocalFallbackEnabled,
      recentFallback
    })
  };
}
