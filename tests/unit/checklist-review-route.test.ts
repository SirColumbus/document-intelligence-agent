import { PATCH } from "@/app/api/documents/[id]/checklist-findings/[findingId]/review/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { updateChecklistFindingReview } from "@/lib/services/checklist-service";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ChecklistFindingDetails } from "@/types/api";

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
  updateChecklistFindingReview: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const updateChecklistFindingReviewMock = updateChecklistFindingReview as jest.MockedFunction<typeof updateChecklistFindingReview>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(documentId = "doc_123", findingId = "finding_123"): { params: Promise<{ id: string; findingId: string }> } {
  return {
    params: Promise.resolve({ id: documentId, findingId })
  };
}

function jsonRequest(body: unknown): Request {
  return {
    json: async () => body
  } as Request;
}

function buildFinding(overrides: Partial<ChecklistFindingDetails> = {}): ChecklistFindingDetails {
  return {
    id: "finding_123",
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
    reviewerStatus: "APPROVED",
    reviewerNote: "Looks right.",
    reviewedBy: "user_123",
    reviewedAt: "2026-06-17T10:02:00.000Z",
    createdAt: "2026-06-17T10:01:00.000Z",
    updatedAt: "2026-06-17T10:02:00.000Z",
    citations: [],
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  updateChecklistFindingReviewMock.mockReset();
  updateChecklistFindingReviewMock.mockResolvedValue(buildFinding());
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("checklist review route", () => {
  it.each(["APPROVED", "REJECTED", "NEEDS_REVIEW"] as const)(
    "validates and records a %s reviewer decision for the current owner",
    async (reviewerStatus) => {
      updateChecklistFindingReviewMock.mockResolvedValue(buildFinding({ reviewerStatus }));

      const response = await PATCH(jsonRequest({ reviewerStatus, reviewerNote: " Looks right. " }), routeContext());
      const body = (await response.json()) as { data?: { finding?: { reviewerStatus?: string } } };

      expect(response.status).toBe(200);
      expect(body.data?.finding?.reviewerStatus).toBe(reviewerStatus);
      expect(updateChecklistFindingReviewMock).toHaveBeenCalledWith({
        documentId: "doc_123",
        findingId: "finding_123",
        userId: "user_123",
        reviewerStatus,
        reviewerNote: "Looks right."
      });
      expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
    }
  );

  it("rejects invalid payloads before auth or service calls", async () => {
    const response = await PATCH(jsonRequest({ reviewerStatus: "PENDING" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe("BAD_REQUEST");
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(updateChecklistFindingReviewMock).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await PATCH(jsonRequest({ reviewerStatus: "REJECTED" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(updateChecklistFindingReviewMock).not.toHaveBeenCalled();
  });

  it("returns 403 when ownership is rejected by the service", async () => {
    updateChecklistFindingReviewMock.mockRejectedValue(new AppError("You do not have access to this resource.", "FORBIDDEN", 403));

    const response = await PATCH(jsonRequest({ reviewerStatus: "NEEDS_REVIEW" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(403);
    expect(body.code).toBe("FORBIDDEN");
  });
});
