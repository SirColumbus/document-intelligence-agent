import { GET, POST } from "@/app/api/projects/[id]/checklist-runs/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { failUnqueuedProjectChecklistRun, listProjectChecklistRunsForProject, startProjectChecklistRun } from "@/lib/services/checklist-service";
import { enqueueProjectChecklistRun } from "@/lib/services/processing/checklist-queue-service";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ProjectChecklistRunDetails } from "@/types/api";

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

jest.mock("@/lib/services/checklist-service", () => ({
  failUnqueuedProjectChecklistRun: jest.fn(),
  listProjectChecklistRunsForProject: jest.fn(),
  startProjectChecklistRun: jest.fn()
}));

jest.mock("@/lib/services/processing/checklist-queue-service", () => ({
  CHECKLIST_QUEUE_FAILURE_REASON: "Checklist run could not be queued. Please try again.",
  enqueueProjectChecklistRun: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const failUnqueuedProjectChecklistRunMock = failUnqueuedProjectChecklistRun as jest.MockedFunction<typeof failUnqueuedProjectChecklistRun>;
const listProjectChecklistRunsForProjectMock = listProjectChecklistRunsForProject as jest.MockedFunction<typeof listProjectChecklistRunsForProject>;
const startProjectChecklistRunMock = startProjectChecklistRun as jest.MockedFunction<typeof startProjectChecklistRun>;
const enqueueProjectChecklistRunMock = enqueueProjectChecklistRun as jest.MockedFunction<typeof enqueueProjectChecklistRun>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(projectId = "project_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: projectId })
  };
}

function requestWithJsonBody(body: unknown): Request {
  return {
    body: {} as ReadableStream<Uint8Array>,
    json: async () => body
  } as Request;
}

function requestWithRawBody(body: string): Request {
  return {
    body: {} as ReadableStream<Uint8Array>,
    text: async () => body
  } as Request;
}

function buildProjectRun(): ProjectChecklistRunDetails {
  return {
    id: "project_run_123",
    projectId: "project_123",
    templateId: "template_123",
    templateKey: "contract_review_standard",
    templateName: "Contract Review - Standard",
    templateVersion: 1,
    status: "RUNNING",
    runState: "pending",
    failureReason: null,
    totalDocuments: 1,
    completedDocuments: 0,
    failedDocuments: 0,
    totalQuestions: 1,
    completedQuestions: 0,
    verifiedFindingCount: 0,
    missingEvidenceCount: 0,
    citationSupportRate: null,
    averageConfidence: null,
    startedAt: "2026-06-29T12:00:00.000Z",
    completedAt: null,
    failedAt: null,
    createdAt: "2026-06-29T12:00:00.000Z",
    updatedAt: "2026-06-29T12:00:00.000Z",
    documents: [
      {
        id: "project_run_document_123",
        projectRunId: "project_run_123",
        projectId: "project_123",
        documentId: "doc_123",
        fileName: "agreement.pdf",
        displayName: "Agreement.pdf",
        projectDocumentId: "membership_123",
        documentRunId: null,
        status: "RUNNING_CHECKLIST",
        runState: "pending",
        failureReason: null,
        totalQuestions: 1,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null,
        startedAt: "2026-06-29T12:00:00.000Z",
        completedAt: null,
        failedAt: null,
        createdAt: "2026-06-29T12:00:00.000Z",
        updatedAt: "2026-06-29T12:00:00.000Z"
      }
    ]
  };
}

function transientDatabaseError(): Error {
  const error = new Error("Can't reach database server at db.example.test:5432");
  error.name = "PrismaClientInitializationError";
  return error;
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  startProjectChecklistRunMock.mockReset();
  startProjectChecklistRunMock.mockResolvedValue({ run: buildProjectRun(), reused: false });
  listProjectChecklistRunsForProjectMock.mockReset();
  listProjectChecklistRunsForProjectMock.mockResolvedValue([buildProjectRun()]);
  failUnqueuedProjectChecklistRunMock.mockReset();
  failUnqueuedProjectChecklistRunMock.mockResolvedValue(undefined);
  enqueueProjectChecklistRunMock.mockReset();
  enqueueProjectChecklistRunMock.mockResolvedValue({ projectId: "project_123", runId: "project_run_123", queued: true });
  logServerErrorMock.mockReset();
  logServerInfoMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("project checklist run GET route", () => {
  it("returns recent project checklist runs scoped to the current user", async () => {
    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { data?: { projectId?: string; runs?: Array<{ id?: string }> } };

    expect(response.status).toBe(200);
    expect(body.data).toEqual({
      projectId: "project_123",
      runs: [
        expect.objectContaining({
          id: "project_run_123"
        })
      ]
    });
    expect(listProjectChecklistRunsForProjectMock).toHaveBeenCalledWith({
      projectId: "project_123",
      userId: "user_123"
    }, 5);
  });

  it("requires authentication before returning project checklist runs", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(listProjectChecklistRunsForProjectMock).not.toHaveBeenCalled();
  });

  it("returns 404 when project checklist run history is requested for another user's project", async () => {
    listProjectChecklistRunsForProjectMock.mockRejectedValue(new AppError("Project was not found.", "NOT_FOUND", 404));

    const response = await GET({} as Request, routeContext("project_456"));
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(listProjectChecklistRunsForProjectMock).toHaveBeenCalledWith({
      projectId: "project_456",
      userId: "user_123"
    }, 5);
  });
});

describe("project checklist run route", () => {
  it("starts and queues a project checklist run scoped to the current user", async () => {
    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { data?: { queued?: boolean; reused?: boolean; run?: { id?: string } } };

    expect(response.status).toBe(200);
    expect(body.data?.queued).toBe(true);
    expect(body.data?.reused).toBe(false);
    expect(body.data?.run?.id).toBe("project_run_123");
    expect(startProjectChecklistRunMock).toHaveBeenCalledWith({
      projectId: "project_123",
      userId: "user_123"
    });
    expect(enqueueProjectChecklistRunMock).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      userId: "user_123"
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith();
  });

  it("retries transient database failures before queuing a project checklist run", async () => {
    startProjectChecklistRunMock
      .mockRejectedValueOnce(transientDatabaseError())
      .mockResolvedValueOnce({ run: buildProjectRun(), reused: false });

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { data?: { queued?: boolean; run?: { id?: string } } };

    expect(response.status).toBe(200);
    expect(body.data?.queued).toBe(true);
    expect(body.data?.run?.id).toBe("project_run_123");
    expect(startProjectChecklistRunMock).toHaveBeenCalledTimes(2);
    expect(enqueueProjectChecklistRunMock).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      userId: "user_123"
    });
  });

  it("returns a safe 503 when the database remains unavailable", async () => {
    const databaseError = transientDatabaseError();
    startProjectChecklistRunMock.mockRejectedValue(databaseError);

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(503);
    expect(body).toEqual({
      error: "Database is temporarily unavailable. Please try again.",
      code: "INTERNAL_ERROR"
    });
    expect(startProjectChecklistRunMock).toHaveBeenCalledTimes(2);
    expect(enqueueProjectChecklistRunMock).not.toHaveBeenCalled();
    expect(logServerErrorMock).toHaveBeenCalledWith("Project checklist run failed.", databaseError, {
      projectId: "project_123"
    });
  });

  it("logs slow project checklist run start phase timings", async () => {
    const nowSpy = jest.spyOn(Date, "now");
    nowSpy
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(1_510)
      .mockReturnValueOnce(1_520)
      .mockReturnValueOnce(2_120)
      .mockReturnValueOnce(2_150);

    try {
      const response = await POST({} as Request, routeContext());

      expect(response.status).toBe(200);
      expect(logServerInfoMock).toHaveBeenCalledWith("Project checklist run request completed slowly.", {
        projectId: "project_123",
        runId: "project_run_123",
        reused: false,
        checklistStartDurationMs: 1_500,
        queueDurationMs: 600,
        totalDurationMs: 2_150
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it.each([
    { documentId: "doc_owned_not_in_project" },
    { documentId: "doc_other_user" },
    { templateKey: "contract_review_standard" }
  ])("rejects client-selected project checklist payloads before auth or service calls", async (payload) => {
    const response = await POST(requestWithJsonBody(payload), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe("BAD_REQUEST");
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(startProjectChecklistRunMock).not.toHaveBeenCalled();
    expect(enqueueProjectChecklistRunMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the user is unauthenticated", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(startProjectChecklistRunMock).not.toHaveBeenCalled();
    expect(enqueueProjectChecklistRunMock).not.toHaveBeenCalled();
  });

  it("returns 403 when project ownership is rejected by the service", async () => {
    startProjectChecklistRunMock.mockRejectedValue(new AppError("You do not have access to this resource.", "FORBIDDEN", 403));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(403);
    expect(body.code).toBe("FORBIDDEN");
    expect(enqueueProjectChecklistRunMock).not.toHaveBeenCalled();
  });

  it("returns 409 when the owned project has no member documents", async () => {
    startProjectChecklistRunMock.mockRejectedValue(new AppError("Project has no member documents available for checklist review.", "CONFLICT", 409));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(409);
    expect(body.code).toBe("CONFLICT");
    expect(enqueueProjectChecklistRunMock).not.toHaveBeenCalled();
  });

  it("returns 500 and marks the run failed when a project run cannot be queued", async () => {
    enqueueProjectChecklistRunMock.mockRejectedValue(new Error("queue unavailable"));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(500);
    expect(body.code).toBe("PROCESSING_FAILED");
    expect(logServerErrorMock).toHaveBeenCalledWith("Project checklist run queue unavailable.", expect.any(Error), {
      projectId: "project_123",
      runId: "project_run_123"
    });
    expect(failUnqueuedProjectChecklistRunMock).toHaveBeenCalledWith({
      runId: "project_run_123",
      userId: "user_123",
      reason: "Checklist run could not be queued. Please try again."
    });
  });

  it("does not fail a reused project run when a duplicate queue attempt fails", async () => {
    startProjectChecklistRunMock.mockResolvedValue({ run: buildProjectRun(), reused: true });
    enqueueProjectChecklistRunMock.mockRejectedValue(new Error("queue unavailable"));

    const response = await POST({} as Request, routeContext());

    expect(response.status).toBe(500);
    expect(failUnqueuedProjectChecklistRunMock).not.toHaveBeenCalled();
  });

  it("treats an empty request body as no payload", async () => {
    const response = await POST(requestWithRawBody(""), routeContext());
    const body = (await response.json()) as { data?: { queued?: boolean; run?: { id?: string } } };

    expect(response.status).toBe(200);
    expect(body.data?.queued).toBe(true);
    expect(body.data?.run?.id).toBe("project_run_123");
  });
});
