import { GET } from "@/app/api/projects/[id]/matrix/cells/[cellId]/evidence/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";
import { getProjectMatrixCellEvidence } from "@/lib/services/checklist-service";
import type { ProjectMatrixCellEvidenceResponse } from "@/types/api";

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
  getProjectMatrixCellEvidence: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const getProjectMatrixCellEvidenceMock = getProjectMatrixCellEvidence as jest.MockedFunction<typeof getProjectMatrixCellEvidence>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;

function routeContext(projectId = "project_123", cellId = "project_cell_123"): { params: Promise<{ id: string; cellId: string }> } {
  return {
    params: Promise.resolve({ id: projectId, cellId })
  };
}

function buildEvidenceResponse(overrides: Partial<ProjectMatrixCellEvidenceResponse> = {}): ProjectMatrixCellEvidenceResponse {
  return {
    projectId: "project_123",
    cellId: "project_cell_123",
    evidenceCount: 1,
    verifiedEvidenceCount: 1,
    evidence: [
      {
        id: "project_cell_evidence_1",
        cellId: "project_cell_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        projectId: "project_123",
        projectDocumentId: "membership_123",
        documentId: "doc_123",
        chunkId: "chunk_123",
        citationIndex: 1,
        quotedText: "Either party may terminate this Agreement.",
        pageNumber: 8,
        section: "Termination",
        chunkPosition: 123,
        chunkContentHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        relevanceScore: 0.91,
        verified: true,
        createdAt: "2026-06-29T12:02:00.000Z"
      }
    ],
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  getProjectMatrixCellEvidenceMock.mockReset();
  getProjectMatrixCellEvidenceMock.mockResolvedValue(buildEvidenceResponse());
  logServerErrorMock.mockReset();
});

describe("project matrix evidence route", () => {
  it("returns all scoped evidence records for the current owner", async () => {
    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { data?: ProjectMatrixCellEvidenceResponse };

    expect(response.status).toBe(200);
    expect(body.data?.evidence).toHaveLength(1);
    expect(body.data?.evidence[0]).toMatchObject({
      quotedText: "Either party may terminate this Agreement.",
      pageNumber: 8,
      chunkId: "chunk_123"
    });
    expect(getProjectMatrixCellEvidenceMock).toHaveBeenCalledWith({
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
    expect(getProjectMatrixCellEvidenceMock).not.toHaveBeenCalled();
  });

  it("returns 404 when the scoped evidence cell lookup misses", async () => {
    getProjectMatrixCellEvidenceMock.mockRejectedValue(new AppError("Project matrix cell was not found.", "NOT_FOUND", 404));

    const response = await GET({} as Request, routeContext("project_456"));
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(logServerErrorMock).toHaveBeenCalledWith("Project matrix cell evidence lookup failed.", expect.any(AppError), {
      projectId: "project_456",
      cellId: "project_cell_123"
    });
  });
});
