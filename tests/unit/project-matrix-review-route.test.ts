import { PATCH } from "@/app/api/projects/[id]/matrix/cells/[cellId]/review/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";
import { updateProjectMatrixCellReview } from "@/lib/services/checklist-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ProjectMatrixCellDetails } from "@/types/api";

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
  updateProjectMatrixCellReview: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const updateProjectMatrixCellReviewMock = updateProjectMatrixCellReview as jest.MockedFunction<typeof updateProjectMatrixCellReview>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(projectId = "project_123", cellId = "project_cell_123"): { params: Promise<{ id: string; cellId: string }> } {
  return {
    params: Promise.resolve({ id: projectId, cellId })
  };
}

function jsonRequest(body: unknown): Request {
  return {
    json: async () => body
  } as Request;
}

function malformedJsonRequest(): Request {
  return {
    json: async (): Promise<unknown> => {
      throw new SyntaxError("Unexpected end of JSON input");
    }
  } as Request;
}

function buildCell(overrides: Partial<ProjectMatrixCellDetails> = {}): ProjectMatrixCellDetails {
  return {
    id: "project_cell_123",
    projectRunId: "project_run_123",
    projectRunDocumentId: "project_run_document_123",
    projectId: "project_123",
    projectDocumentId: "membership_123",
    documentId: "doc_123",
    sourceFindingId: "finding_123",
    questionId: "question_123",
    questionKey: "governing_law",
    questionLabel: "Governing Law",
    questionPrompt: "Identify governing law.",
    questionPosition: 1,
    status: "FOUND",
    executionStatus: "COMPLETED",
    riskLevel: "NONE",
    answer: "New York law applies.",
    rationale: null,
    confidence: 0.94,
    citationQuoteVerified: true,
    evidenceMissing: false,
    qualityIssues: [],
    reviewerStatus: "NEEDS_REVIEW",
    reviewerNote: "Needs counsel review.",
    reviewedBy: "user_123",
    reviewedAt: "2026-06-29T12:10:00.000Z",
    createdAt: "2026-06-29T12:01:00.000Z",
    updatedAt: "2026-06-29T12:10:00.000Z",
    evidenceCount: 0,
    verifiedEvidenceCount: 0,
    evidence: [],
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  updateProjectMatrixCellReviewMock.mockReset();
  updateProjectMatrixCellReviewMock.mockResolvedValue(buildCell());
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("project matrix review route", () => {
  it.each(["APPROVED", "REJECTED", "NEEDS_REVIEW"] as const)(
    "validates and records a %s project matrix reviewer decision for the current owner",
    async (reviewerStatus) => {
      updateProjectMatrixCellReviewMock.mockResolvedValue(buildCell({ reviewerStatus }));

      const response = await PATCH(jsonRequest({ reviewerStatus, reviewerNote: " Needs counsel review. " }), routeContext());
      const body = (await response.json()) as { data?: { cell?: { reviewerStatus?: string } } };

      expect(response.status).toBe(200);
      expect(body.data?.cell?.reviewerStatus).toBe(reviewerStatus);
      expect(updateProjectMatrixCellReviewMock).toHaveBeenCalledWith({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_123",
        reviewerStatus,
        reviewerNote: "Needs counsel review."
      });
      expect(revalidateWorkspaceViewsMock).toHaveBeenCalledTimes(1);
    }
  );

  it("rejects malformed JSON before auth or service calls", async () => {
    const response = await PATCH(malformedJsonRequest(), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Project matrix review request body must be valid JSON.",
      code: "BAD_REQUEST"
    });
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(updateProjectMatrixCellReviewMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("rejects invalid payloads before auth or service calls", async () => {
    const response = await PATCH(jsonRequest({ reviewerStatus: "PENDING" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe("BAD_REQUEST");
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(updateProjectMatrixCellReviewMock).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await PATCH(jsonRequest({ reviewerStatus: "APPROVED" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(updateProjectMatrixCellReviewMock).not.toHaveBeenCalled();
  });

  it("returns 404 when the scoped project matrix cell lookup misses", async () => {
    updateProjectMatrixCellReviewMock.mockRejectedValue(new AppError("Project matrix cell was not found.", "NOT_FOUND", 404));

    const response = await PATCH(jsonRequest({ reviewerStatus: "APPROVED" }), routeContext("project_456"));
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe("NOT_FOUND");
    expect(logServerErrorMock).toHaveBeenCalledWith("Project matrix cell review failed.", expect.any(AppError), {
      projectId: "project_456",
      cellId: "project_cell_123"
    });
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });
});
