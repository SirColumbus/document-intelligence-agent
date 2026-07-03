import { GET } from "@/app/api/projects/[id]/matrix/cells/[cellId]/trace/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";
import { getProjectMatrixCellTrace } from "@/lib/services/checklist-service";
import type { WorkflowTraceEventDetails } from "@/types/api";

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
  getProjectMatrixCellTrace: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const getProjectMatrixCellTraceMock = getProjectMatrixCellTrace as jest.MockedFunction<typeof getProjectMatrixCellTrace>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;

function routeContext(projectId = "project_123", cellId = "project_cell_123"): { params: Promise<{ id: string; cellId: string }> } {
  return {
    params: Promise.resolve({ id: projectId, cellId })
  };
}

function buildTraceEvent(overrides: Partial<WorkflowTraceEventDetails> = {}): WorkflowTraceEventDetails {
  return {
    id: "trace_1",
    projectId: "project_123",
    projectRunId: "project_run_123",
    projectRunDocumentId: "project_run_document_123",
    projectDocumentId: "membership_123",
    documentId: "doc_123",
    documentRunId: "run_123",
    sourceFindingId: "finding_123",
    projectMatrixCellId: "project_cell_123",
    questionId: "question_1",
    eventType: "RETRIEVAL",
    status: "COMPLETED",
    sequence: 30,
    title: "Retrieved source evidence",
    summary: "1 cited source chunk was persisted for this cell.",
    metadata: {
      citationCount: 1
    },
    occurredAt: "2026-06-29T12:01:00.000Z",
    createdAt: "2026-06-29T12:01:00.000Z",
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  getProjectMatrixCellTraceMock.mockReset();
  getProjectMatrixCellTraceMock.mockResolvedValue([buildTraceEvent()]);
  logServerErrorMock.mockReset();
});

describe("project matrix trace route", () => {
  it("returns scoped workflow trace events for the current owner", async () => {
    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { data?: { trace?: WorkflowTraceEventDetails[] } };

    expect(response.status).toBe(200);
    expect(body.data?.trace).toHaveLength(1);
    expect(body.data?.trace?.[0]).toMatchObject({
      eventType: "RETRIEVAL",
      sequence: 30
    });
    expect(getProjectMatrixCellTraceMock).toHaveBeenCalledWith({
      projectId: "project_123",
      cellId: "project_cell_123",
      userId: "user_123"
    });
  });

  it("returns 401 when unauthenticated", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(getProjectMatrixCellTraceMock).not.toHaveBeenCalled();
  });

  it("returns 404 when the scoped trace cell lookup misses", async () => {
    getProjectMatrixCellTraceMock.mockRejectedValue(new AppError("Project matrix cell was not found.", "NOT_FOUND", 404));

    const response = await GET({} as Request, routeContext("project_456"));
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(logServerErrorMock).toHaveBeenCalledWith("Project matrix cell trace lookup failed.", expect.any(AppError), {
      projectId: "project_456",
      cellId: "project_cell_123"
    });
  });
});
