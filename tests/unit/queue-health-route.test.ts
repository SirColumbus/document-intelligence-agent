import { GET } from "@/app/api/queue/health/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body
    })
  }
}));

jest.mock("@/lib/auth/supabase-server", () => ({
  requireCurrentUser: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  logServerErrorMock.mockReset();
});

describe("queue health route", () => {
  it("returns authenticated non-secret queue health facts", async () => {
    const response = await GET();
    const body = (await response.json()) as {
      data?: {
        runtimeMode?: string;
        provider?: string;
        servePath?: string;
        directLocalFallbackEnabled?: boolean;
        registeredFunctions?: Array<{ id?: string; trigger?: { type?: string; name?: string; schedule?: string } }>;
        fallbackBehaviors?: Array<{ operation?: string; queueFailureBehavior?: string }>;
        recentFallback?: unknown;
        status?: string;
        message?: string;
      };
    };

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({
      runtimeMode: "non-production",
      provider: "inngest",
      servePath: "/api/inngest",
      directLocalFallbackEnabled: true,
      recentFallback: null,
      status: "fallback-enabled"
    });
    expect(body.data?.registeredFunctions).toEqual([
      {
        id: "process-document",
        trigger: {
          type: "event",
          name: "document/process.requested"
        }
      },
      {
        id: "continue-document-embedding-indexing",
        trigger: {
          type: "event",
          name: "document/embedding-indexing.continue"
        }
      },
      {
        id: "continue-document-metadata-extraction",
        trigger: {
          type: "event",
          name: "document/metadata-extraction.continue"
        }
      },
      {
        id: "recover-document-processing",
        trigger: {
          type: "cron",
          schedule: "*/5 * * * *"
        }
      },
      {
        id: "dispatch-document-processing-queue-outbox",
        trigger: {
          type: "cron",
          schedule: "* * * * *"
        }
      },
      {
        id: "dispatch-requested-document-processing-queue-outbox",
        trigger: {
          type: "event",
          name: "document-processing-outbox/dispatch.requested"
        }
      },
      {
        id: "run-checklist",
        trigger: {
          type: "event",
          name: "checklist/run.requested"
        }
      },
      {
        id: "run-project-checklist",
        trigger: {
          type: "event",
          name: "checklist/project-run.requested"
        }
      },
      {
        id: "run-project-checklist-document",
        trigger: {
          type: "event",
          name: "checklist/project-document-run.requested"
        }
      },
      {
        id: "storage-cleanup",
        trigger: {
          type: "cron",
          schedule: "*/15 * * * *"
        }
      }
    ]);
    expect(body.data?.fallbackBehaviors).toContainEqual({
      operation: "document.retry",
      queueFailureBehavior: "local-direct"
    });
    expect(body.data?.message).toContain("Non-production retry fallback is enabled");
    expect(JSON.stringify(body)).not.toContain("INNGEST_EVENT_KEY");
    expect(JSON.stringify(body)).not.toContain("INNGEST_SIGNING_KEY");
  });

  it("requires authentication", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET();
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(logServerErrorMock).toHaveBeenCalledWith("Queue health check failed.", expect.any(AppError));
  });
});
