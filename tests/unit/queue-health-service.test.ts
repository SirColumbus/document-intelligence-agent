import {
  getQueueHealthStatus,
  recordQueueFallbackFinished,
  recordQueueFallbackStarted
} from "@/lib/services/processing/queue-health-service";
import { logServerInfo } from "@/lib/server/logger";

jest.mock("@/lib/server/logger", () => ({
  logServerInfo: jest.fn()
}));

const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;

beforeEach(() => {
  logServerInfoMock.mockReset();
});

describe("queue health service", () => {
  it("keeps active local fallback state accurate across overlapping attempts", () => {
    const firstFallback = recordQueueFallbackStarted({
      documentId: "doc_first",
      route: "document.retry"
    });
    const secondFallback = recordQueueFallbackStarted({
      documentId: "doc_second",
      route: "document.retry"
    });

    expect(getQueueHealthStatus().recentFallback).toMatchObject({
      route: "document.retry",
      status: "running",
      startedAt: secondFallback.startedAt,
      completedAt: null
    });

    recordQueueFallbackFinished({
      fallback: firstFallback,
      status: "completed"
    });

    expect(getQueueHealthStatus().recentFallback).toMatchObject({
      route: "document.retry",
      status: "running",
      startedAt: secondFallback.startedAt,
      completedAt: null
    });

    recordQueueFallbackFinished({
      fallback: secondFallback,
      status: "failed"
    });

    expect(getQueueHealthStatus().recentFallback).toMatchObject({
      route: "document.retry",
      status: "failed",
      startedAt: secondFallback.startedAt
    });
    expect(getQueueHealthStatus().recentFallback?.completedAt).toEqual(expect.any(String));
    expect(logServerInfoMock).toHaveBeenCalledWith("Direct local queue fallback started.", expect.objectContaining({
      documentId: "doc_first",
      queueMode: "local-direct"
    }));
    expect(logServerInfoMock).toHaveBeenCalledWith("Direct local queue fallback finished.", expect.objectContaining({
      documentId: "doc_second",
      activeFallbacks: 0
    }));
  });
});
