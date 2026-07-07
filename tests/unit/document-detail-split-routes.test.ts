import { GET as getFindingCitations } from "@/app/api/documents/[id]/checklist-findings/[findingId]/citations/route";
import { GET as listRunFindings } from "@/app/api/documents/[id]/checklist-runs/[runId]/findings/route";
import { GET as getLatestRunSummary } from "@/app/api/documents/[id]/checklist-runs/latest/summary/route";
import { GET as getLatestRunWorkspace } from "@/app/api/documents/[id]/checklist-runs/latest/workspace/route";
import { GET as getProcessingStatus } from "@/app/api/documents/[id]/processing-status/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import {
  getOwnedChecklistFindingCitations,
  getOwnedDocumentProcessingStatus,
  getOwnedLatestChecklistRunSummary,
  getOwnedLatestChecklistRunWorkspace,
  listOwnedChecklistRunFindings
} from "@/lib/services/document-service";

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

jest.mock("@/lib/services/document-service", () => ({
  getOwnedChecklistFindingCitations: jest.fn(),
  getOwnedDocumentProcessingStatus: jest.fn(),
  getOwnedLatestChecklistRunSummary: jest.fn(),
  getOwnedLatestChecklistRunWorkspace: jest.fn(),
  listOwnedChecklistRunFindings: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const getOwnedChecklistFindingCitationsMock = getOwnedChecklistFindingCitations as jest.MockedFunction<typeof getOwnedChecklistFindingCitations>;
const getOwnedDocumentProcessingStatusMock = getOwnedDocumentProcessingStatus as jest.MockedFunction<typeof getOwnedDocumentProcessingStatus>;
const getOwnedLatestChecklistRunSummaryMock = getOwnedLatestChecklistRunSummary as jest.MockedFunction<typeof getOwnedLatestChecklistRunSummary>;
const getOwnedLatestChecklistRunWorkspaceMock = getOwnedLatestChecklistRunWorkspace as jest.MockedFunction<typeof getOwnedLatestChecklistRunWorkspace>;
const listOwnedChecklistRunFindingsMock = listOwnedChecklistRunFindings as jest.MockedFunction<typeof listOwnedChecklistRunFindings>;

function documentContext(documentId = "doc_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: documentId })
  };
}

function runContext(documentId = "doc_123", runId = "run_123"): { params: Promise<{ id: string; runId: string }> } {
  return {
    params: Promise.resolve({ id: documentId, runId })
  };
}

function findingContext(documentId = "doc_123", findingId = "finding_123"): { params: Promise<{ id: string; findingId: string }> } {
  return {
    params: Promise.resolve({ id: documentId, findingId })
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  getOwnedChecklistFindingCitationsMock.mockReset();
  getOwnedChecklistFindingCitationsMock.mockResolvedValue({
    documentId: "doc_123",
    findingId: "finding_123",
    citations: []
  });
  getOwnedDocumentProcessingStatusMock.mockReset();
  getOwnedDocumentProcessingStatusMock.mockResolvedValue({
    id: "doc_123",
    fileName: "contract.pdf",
    displayName: "Contract",
    description: null,
    project: null,
    mimeType: "application/pdf",
    sizeBytes: 1024,
    documentType: "CONTRACT",
    status: "EXTRACTED",
    processingRunId: null,
    uploadDate: "2026-06-17T10:00:00.000Z",
    updatedAt: "2026-06-17T10:00:00.000Z",
    contentLoaded: false,
    workspaceLoaded: true,
    pageCount: 4,
    failureReason: null,
    extraction: null,
    artifacts: [],
    chunkCount: 10,
    indexingProgress: {
      totalChunks: 10,
      indexedChunks: 10
    },
    processingState: {
      currentStage: "READY_FOR_CHECKLIST",
      stageStatus: "COMPLETED",
      progress: {
        totalChunks: 10,
        indexedChunks: 10,
        pageCount: 4,
        percent: 100
      },
      retryable: false,
      stalled: false,
      message: "Ready for checklist",
      stages: []
    }
  });
  getOwnedLatestChecklistRunSummaryMock.mockReset();
  getOwnedLatestChecklistRunSummaryMock.mockResolvedValue({
    documentId: "doc_123",
    run: null
  });
  getOwnedLatestChecklistRunWorkspaceMock.mockReset();
  getOwnedLatestChecklistRunWorkspaceMock.mockResolvedValue({
    documentId: "doc_123",
    run: null,
    findings: null
  });
  listOwnedChecklistRunFindingsMock.mockReset();
  listOwnedChecklistRunFindingsMock.mockResolvedValue({
    documentId: "doc_123",
    runId: "run_123",
    findings: [],
    nextCursor: null,
    hasMore: false
  });
});

describe("document detail split routes", () => {
  it("returns processing status through the authenticated owner scope", async () => {
    const response = await getProcessingStatus({} as Request, documentContext());

    expect(response.status).toBe(200);
    expect(getOwnedDocumentProcessingStatusMock).toHaveBeenCalledWith("doc_123", "user_123");
  });

  it("returns the latest checklist run summary through the authenticated owner scope", async () => {
    const response = await getLatestRunSummary({} as Request, documentContext());

    expect(response.status).toBe(200);
    expect(getOwnedLatestChecklistRunSummaryMock).toHaveBeenCalledWith("doc_123", "user_123");
  });

  it("returns the latest checklist workspace through the authenticated owner scope", async () => {
    const response = await getLatestRunWorkspace(
      { url: "http://localhost/api/documents/doc_123/checklist-runs/latest/workspace?take=50" } as Request,
      documentContext()
    );

    expect(response.status).toBe(200);
    expect(getOwnedLatestChecklistRunWorkspaceMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      take: 50
    });
  });

  it("lists checklist findings with bounded query params through the authenticated owner scope", async () => {
    const response = await listRunFindings(
      { url: "http://localhost/api/documents/doc_123/checklist-runs/run_123/findings?take=25&cursor=finding_123" } as Request,
      runContext()
    );

    expect(response.status).toBe(200);
    expect(listOwnedChecklistRunFindingsMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      runId: "run_123",
      userId: "user_123",
      cursor: "finding_123",
      take: 25
    });
  });

  it("rejects invalid finding list query params before service access", async () => {
    const response = await listRunFindings(
      { url: "http://localhost/api/documents/doc_123/checklist-runs/run_123/findings?take=500" } as Request,
      runContext()
    );
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(400);
    expect(body.code).toBe("BAD_REQUEST");
    expect(listOwnedChecklistRunFindingsMock).not.toHaveBeenCalled();
  });

  it("returns finding citations through the authenticated owner scope", async () => {
    const response = await getFindingCitations({} as Request, findingContext());

    expect(response.status).toBe(200);
    expect(getOwnedChecklistFindingCitationsMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      findingId: "finding_123",
      userId: "user_123"
    });
  });

  it("denies unauthenticated split-route reads without falling through to service access", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await getLatestRunSummary({} as Request, documentContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(getOwnedLatestChecklistRunSummaryMock).not.toHaveBeenCalled();
  });
});
