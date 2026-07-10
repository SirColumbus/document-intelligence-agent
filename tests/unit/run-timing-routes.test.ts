import { GET as GET_DOCUMENT_TIMING } from "@/app/api/documents/[id]/checklist-runs/[runId]/timing/route";
import { GET as GET_DOCUMENT_PROCESSING_TIMING } from "@/app/api/documents/[id]/processing-runs/[processingRunId]/timing/route";
import { GET as GET_PROJECT_TIMING } from "@/app/api/projects/[id]/checklist-runs/[runId]/timing/route";
import { GET as GET_QUEUE_BACKLOG } from "@/app/api/queue/backlog/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";
import {
  getDocumentChecklistRunTimingSummary,
  getDocumentProcessingRunTimingSummary,
  getProjectChecklistRunTimingSummary,
  getQueueBacklogSummary
} from "@/lib/services/processing/run-timing-service";
import type {
  DocumentChecklistRunTimingResponse,
  DocumentProcessingRunTimingResponse,
  ProjectChecklistRunTimingResponse,
  QueueBacklogResponse
} from "@/types/api";

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body
    })
  }
}));

jest.mock("@/lib/env", () => ({
  requireDatabaseUrl: jest.fn()
}));

jest.mock("@/lib/auth/supabase-server", () => ({
  requireCurrentUser: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/services/processing/run-timing-service", () => ({
  getDocumentChecklistRunTimingSummary: jest.fn(),
  getDocumentProcessingRunTimingSummary: jest.fn(),
  getProjectChecklistRunTimingSummary: jest.fn(),
  getQueueBacklogSummary: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const getDocumentChecklistRunTimingSummaryMock =
  getDocumentChecklistRunTimingSummary as jest.MockedFunction<typeof getDocumentChecklistRunTimingSummary>;
const getDocumentProcessingRunTimingSummaryMock =
  getDocumentProcessingRunTimingSummary as jest.MockedFunction<typeof getDocumentProcessingRunTimingSummary>;
const getProjectChecklistRunTimingSummaryMock =
  getProjectChecklistRunTimingSummary as jest.MockedFunction<typeof getProjectChecklistRunTimingSummary>;
const getQueueBacklogSummaryMock = getQueueBacklogSummary as jest.MockedFunction<typeof getQueueBacklogSummary>;

function documentTimingContext(documentId = "doc_123", runId = "run_123"): { params: Promise<{ id: string; runId: string }> } {
  return {
    params: Promise.resolve({ id: documentId, runId })
  };
}

function documentProcessingTimingContext(
  documentId = "doc_123",
  processingRunId = "processing_run_123"
): { params: Promise<{ id: string; processingRunId: string }> } {
  return {
    params: Promise.resolve({ id: documentId, processingRunId })
  };
}

function projectTimingContext(projectId = "project_123", runId = "project_run_123"): { params: Promise<{ id: string; runId: string }> } {
  return {
    params: Promise.resolve({ id: projectId, runId })
  };
}

function buildDocumentTiming(): DocumentChecklistRunTimingResponse {
  return {
    documentId: "doc_123",
    runId: "run_123",
    status: "COMPLETED",
    startedAt: "2026-07-02T10:00:00.000Z",
    completedAt: "2026-07-02T10:00:03.000Z",
    failedAt: null,
    runElapsedMs: 3000,
    recordedDurationMs: 2400,
    phaseCount: 1,
    runningPhaseCount: 0,
    completedPhaseCount: 1,
    failedPhaseCount: 0,
    waterfall: []
  };
}

function buildDocumentProcessingTiming(): DocumentProcessingRunTimingResponse {
  return {
    documentId: "doc_123",
    processingRunId: "processing_run_123",
    currentProcessingRun: true,
    runId: "processing_run_123",
    status: "PROCESSING",
    startedAt: "2026-07-02T10:00:00.000Z",
    completedAt: null,
    failedAt: null,
    runElapsedMs: 5000,
    recordedDurationMs: 3000,
    phaseCount: 2,
    runningPhaseCount: 1,
    completedPhaseCount: 1,
    failedPhaseCount: 0,
    waterfall: []
  };
}

function buildProjectTiming(): ProjectChecklistRunTimingResponse {
  return {
    projectId: "project_123",
    totalDocuments: 2,
    completedDocuments: 1,
    failedDocuments: 0,
    runId: "project_run_123",
    status: "RUNNING",
    startedAt: "2026-07-02T10:00:00.000Z",
    completedAt: null,
    failedAt: null,
    runElapsedMs: 5000,
    recordedDurationMs: 3000,
    phaseCount: 2,
    runningPhaseCount: 1,
    completedPhaseCount: 1,
    failedPhaseCount: 0,
    waterfall: []
  };
}

function buildQueueBacklog(): QueueBacklogResponse {
  return {
    generatedAt: "2026-07-02T10:00:00.000Z",
    scope: "current-user",
    provider: "inngest",
    documentProcessingOutbox: {
      totalBacklogCount: 3,
      pendingCount: 2,
      claimableCount: 1,
      runningCount: 1,
      failedCount: 0,
      deferredCount: 1,
      oldestQueuedAt: "2026-07-02T09:55:00.000Z",
      oldestQueuedAgeMs: 300000,
      buckets: []
    },
    documentChecklistRuns: {
      totalBacklogCount: 2,
      queuedCount: 1,
      runningCount: 1,
      staleCount: 0,
      claimableCount: 1,
      failedCount: 0,
      oldestQueuedAt: "2026-07-02T09:58:00.000Z",
      oldestQueuedAgeMs: 120000
    },
    projectChecklistRuns: {
      totalBacklogCount: 1,
      queuedCount: 0,
      runningCount: 1,
      staleCount: 0,
      claimableCount: 0,
      failedCount: 0,
      oldestQueuedAt: "2026-07-02T09:59:00.000Z",
      oldestQueuedAgeMs: 60000
    },
    projectChecklistRunDocuments: {
      totalBacklogCount: 4,
      queuedCount: 3,
      runningCount: 1,
      staleCount: 0,
      claimableCount: 3,
      failedCount: 0,
      oldestQueuedAt: "2026-07-02T09:57:00.000Z",
      oldestQueuedAgeMs: 180000
    }
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com", app_metadata: { role: "admin" } });
  logServerErrorMock.mockReset();
  getDocumentChecklistRunTimingSummaryMock.mockReset();
  getDocumentChecklistRunTimingSummaryMock.mockResolvedValue(buildDocumentTiming());
  getDocumentProcessingRunTimingSummaryMock.mockReset();
  getDocumentProcessingRunTimingSummaryMock.mockResolvedValue(buildDocumentProcessingTiming());
  getProjectChecklistRunTimingSummaryMock.mockReset();
  getProjectChecklistRunTimingSummaryMock.mockResolvedValue(buildProjectTiming());
  getQueueBacklogSummaryMock.mockReset();
  getQueueBacklogSummaryMock.mockResolvedValue(buildQueueBacklog());
});

describe("run timing routes", () => {
  it("returns document checklist run timing scoped to the authenticated user", async () => {
    const response = await GET_DOCUMENT_TIMING({} as Request, documentTimingContext());
    const body = (await response.json()) as { data?: DocumentChecklistRunTimingResponse };

    expect(response.status).toBe(200);
    expect(body.data?.runId).toBe("run_123");
    expect(getDocumentChecklistRunTimingSummaryMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      runId: "run_123"
    });
  });

  it("returns document processing run timing scoped to the authenticated user", async () => {
    const response = await GET_DOCUMENT_PROCESSING_TIMING({} as Request, documentProcessingTimingContext());
    const body = (await response.json()) as { data?: DocumentProcessingRunTimingResponse };

    expect(response.status).toBe(200);
    expect(body.data?.processingRunId).toBe("processing_run_123");
    expect(getDocumentProcessingRunTimingSummaryMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "processing_run_123"
    });
  });

  it("returns a safe not-found error for another user's document processing run", async () => {
    const notFound = new AppError("Document processing run was not found.", "NOT_FOUND", 404);
    getDocumentProcessingRunTimingSummaryMock.mockRejectedValue(notFound);

    const response = await GET_DOCUMENT_PROCESSING_TIMING(
      {} as Request,
      documentProcessingTimingContext("doc_other", "processing_run_other")
    );
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(logServerErrorMock).toHaveBeenCalledWith("Document processing run timing summary failed.", notFound, {
      documentId: "doc_other",
      processingRunId: "processing_run_other"
    });
  });

  it("returns a safe not-found error for another user's document run", async () => {
    const notFound = new AppError("Checklist run was not found.", "NOT_FOUND", 404);
    getDocumentChecklistRunTimingSummaryMock.mockRejectedValue(notFound);

    const response = await GET_DOCUMENT_TIMING({} as Request, documentTimingContext("doc_other", "run_other"));
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(logServerErrorMock).toHaveBeenCalledWith("Document checklist run timing summary failed.", notFound, {
      documentId: "doc_other",
      runId: "run_other"
    });
  });

  it("requires authentication before document run timing lookup", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET_DOCUMENT_TIMING({} as Request, documentTimingContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(getDocumentChecklistRunTimingSummaryMock).not.toHaveBeenCalled();
  });

  it("requires authentication before document processing timing lookup", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET_DOCUMENT_PROCESSING_TIMING({} as Request, documentProcessingTimingContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(getDocumentProcessingRunTimingSummaryMock).not.toHaveBeenCalled();
  });

  it("requires authentication before project run timing lookup", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET_PROJECT_TIMING({} as Request, projectTimingContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(getProjectChecklistRunTimingSummaryMock).not.toHaveBeenCalled();
  });

  it("requires admin access before returning operational timing details", async () => {
    requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com", app_metadata: { role: "member" } });

    const response = await GET_PROJECT_TIMING({} as Request, projectTimingContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(403);
    expect(body.code).toBe("FORBIDDEN");
    expect(getProjectChecklistRunTimingSummaryMock).not.toHaveBeenCalled();
  });

  it("does not accept non-canonical admin metadata aliases for operational timing", async () => {
    requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com", app_metadata: { admin: true, roles: ["admin"] } });

    const response = await GET_PROJECT_TIMING({} as Request, projectTimingContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(403);
    expect(body.code).toBe("FORBIDDEN");
    expect(getProjectChecklistRunTimingSummaryMock).not.toHaveBeenCalled();
  });

  it("returns project checklist run timing scoped to the authenticated user", async () => {
    const response = await GET_PROJECT_TIMING({} as Request, projectTimingContext());
    const body = (await response.json()) as { data?: ProjectChecklistRunTimingResponse };

    expect(response.status).toBe(200);
    expect(body.data?.projectId).toBe("project_123");
    expect(getProjectChecklistRunTimingSummaryMock).toHaveBeenCalledWith({
      userId: "user_123",
      projectId: "project_123",
      runId: "project_run_123"
    });
  });

  it("returns a current-user queue backlog summary", async () => {
    const response = await GET_QUEUE_BACKLOG();
    const body = (await response.json()) as { data?: QueueBacklogResponse };

    expect(response.status).toBe(200);
    expect(body.data?.scope).toBe("current-user");
    expect(body.data?.documentProcessingOutbox.pendingCount).toBe(2);
    expect(body.data?.documentChecklistRuns.claimableCount).toBe(1);
    expect(body.data?.projectChecklistRuns.runningCount).toBe(1);
    expect(body.data?.projectChecklistRunDocuments.queuedCount).toBe(3);
    expect(getQueueBacklogSummaryMock).toHaveBeenCalledWith({
      userId: "user_123"
    });
  });

  it("requires authentication before returning queue backlog", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET_QUEUE_BACKLOG();
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(getQueueBacklogSummaryMock).not.toHaveBeenCalled();
  });
});
