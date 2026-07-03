import { POST } from "@/app/api/documents/[id]/checklist-runs/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { failUnqueuedChecklistRun, startDocumentChecklistRun } from "@/lib/services/checklist-service";
import { enqueueChecklistRun } from "@/lib/services/processing/checklist-queue-service";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ChecklistRunDetails } from "@/types/api";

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
  failUnqueuedChecklistRun: jest.fn(),
  startDocumentChecklistRun: jest.fn()
}));

jest.mock("@/lib/services/processing/checklist-queue-service", () => ({
  CHECKLIST_QUEUE_FAILURE_REASON: "Checklist run could not be queued. Please try again.",
  enqueueChecklistRun: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const failUnqueuedChecklistRunMock = failUnqueuedChecklistRun as jest.MockedFunction<typeof failUnqueuedChecklistRun>;
const startDocumentChecklistRunMock = startDocumentChecklistRun as jest.MockedFunction<typeof startDocumentChecklistRun>;
const enqueueChecklistRunMock = enqueueChecklistRun as jest.MockedFunction<typeof enqueueChecklistRun>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(documentId = "doc_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: documentId })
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

function requestWithMalformedJsonBody(): Request {
  return requestWithRawBody("{");
}

function buildRun(): ChecklistRunDetails {
  return {
    id: "run_123",
    documentId: "doc_123",
    templateId: "template_123",
    templateKey: "contract_review_standard",
    templateName: "Contract Review - Standard",
    templateVersion: 1,
    status: "COMPLETED",
    failureReason: null,
    totalQuestions: 1,
    completedQuestions: 1,
    verifiedFindingCount: 1,
    missingEvidenceCount: 0,
    citationSupportRate: 1,
    averageConfidence: 0.94,
    startedAt: "2026-06-17T10:00:00.000Z",
    completedAt: "2026-06-17T10:01:00.000Z",
    failedAt: null,
    createdAt: "2026-06-17T10:00:00.000Z",
    updatedAt: "2026-06-17T10:01:00.000Z",
    findings: []
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  startDocumentChecklistRunMock.mockReset();
  startDocumentChecklistRunMock.mockResolvedValue({ run: buildRun(), reused: false });
  failUnqueuedChecklistRunMock.mockReset();
  failUnqueuedChecklistRunMock.mockResolvedValue(undefined);
  enqueueChecklistRunMock.mockReset();
  enqueueChecklistRunMock.mockResolvedValue({ documentId: "doc_123", runId: "run_123", queued: true });
  logServerErrorMock.mockReset();
  logServerInfoMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("checklist run route", () => {
  it("starts and queues a checklist run scoped to the current user", async () => {
    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { data?: { queued?: boolean; reused?: boolean; run?: { id?: string } } };

    expect(response.status).toBe(200);
    expect(body.data?.queued).toBe(true);
    expect(body.data?.reused).toBe(false);
    expect(body.data?.run?.id).toBe("run_123");
    expect(startDocumentChecklistRunMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123"
    });
    expect(enqueueChecklistRunMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      runId: "run_123",
      userId: "user_123"
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("logs slow checklist run start phase timings", async () => {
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
      expect(logServerInfoMock).toHaveBeenCalledWith("Checklist run request completed slowly.", {
        documentId: "doc_123",
        runId: "run_123",
        reused: false,
        checklistStartDurationMs: 1_500,
        queueDurationMs: 600,
        totalDurationMs: 2_150
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("treats an empty request body as no payload", async () => {
    const response = await POST(requestWithRawBody(""), routeContext());
    const body = (await response.json()) as { data?: { queued?: boolean; run?: { id?: string } } };

    expect(response.status).toBe(200);
    expect(body.data?.queued).toBe(true);
    expect(body.data?.run?.id).toBe("run_123");
    expect(startDocumentChecklistRunMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123"
    });
    expect(enqueueChecklistRunMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      runId: "run_123",
      userId: "user_123"
    });
  });

  it("rejects non-empty payloads before auth or service calls", async () => {
    const response = await POST(requestWithJsonBody({ templateKey: "contract_review_standard" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe("BAD_REQUEST");
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(startDocumentChecklistRunMock).not.toHaveBeenCalled();
    expect(enqueueChecklistRunMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON before auth or service calls", async () => {
    const response = await POST(requestWithMalformedJsonBody(), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe("BAD_REQUEST");
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(startDocumentChecklistRunMock).not.toHaveBeenCalled();
    expect(enqueueChecklistRunMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns 401 when the user is unauthenticated", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(startDocumentChecklistRunMock).not.toHaveBeenCalled();
    expect(enqueueChecklistRunMock).not.toHaveBeenCalled();
  });

  it("returns 403 when ownership is rejected by the service", async () => {
    startDocumentChecklistRunMock.mockRejectedValue(new AppError("You do not have access to this resource.", "FORBIDDEN", 403));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(403);
    expect(body.code).toBe("FORBIDDEN");
    expect(enqueueChecklistRunMock).not.toHaveBeenCalled();
  });

  it("returns 500 when a run cannot be queued", async () => {
    enqueueChecklistRunMock.mockRejectedValue(new Error("queue unavailable"));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(500);
    expect(body.code).toBe("PROCESSING_FAILED");
    expect(logServerErrorMock).toHaveBeenCalledWith("Checklist run queue unavailable.", expect.any(Error), {
      documentId: "doc_123",
      runId: "run_123"
    });
    expect(failUnqueuedChecklistRunMock).toHaveBeenCalledWith({
      runId: "run_123",
      userId: "user_123",
      reason: "Checklist run could not be queued. Please try again."
    });
  });

  it("does not fail a reused run when a duplicate queue attempt fails", async () => {
    startDocumentChecklistRunMock.mockResolvedValue({ run: buildRun(), reused: true });
    enqueueChecklistRunMock.mockRejectedValue(new Error("queue unavailable"));

    const response = await POST({} as Request, routeContext());

    expect(response.status).toBe(500);
    expect(failUnqueuedChecklistRunMock).not.toHaveBeenCalled();
  });
});
