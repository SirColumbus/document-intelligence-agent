import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import DocumentDetailPage from "@/app/(workspace)/dashboard/documents/[id]/page";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { getOwnedDocumentWorkspaceShell } from "@/lib/services/document-service";
import { getQueueHealthStatus } from "@/lib/services/processing/queue-health-service";
import type { DocumentDetails, QueueHealthResponse } from "@/types/api";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  })
}));

jest.mock("@/app/(workspace)/documents/[id]/document-detail-client", () => ({
  DocumentDetailClient: ({ initialDocument }: { initialDocument: DocumentDetails }) => (
    <div data-testid="document-detail-client">{initialDocument.displayName}</div>
  )
}));

jest.mock("@/lib/auth/supabase-server", () => ({
  getCurrentUser: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  getOwnedDocumentWorkspaceShell: jest.fn()
}));

jest.mock("@/lib/services/processing/queue-health-service", () => ({
  getQueueHealthStatus: jest.fn()
}));

const getCurrentUserMock = getCurrentUser as jest.MockedFunction<typeof getCurrentUser>;
const getOwnedDocumentWorkspaceShellMock = getOwnedDocumentWorkspaceShell as jest.MockedFunction<
  typeof getOwnedDocumentWorkspaceShell
>;
const getQueueHealthStatusMock = getQueueHealthStatus as jest.MockedFunction<typeof getQueueHealthStatus>;

function buildDocument(overrides: Partial<DocumentDetails> = {}): DocumentDetails {
  return {
    id: "doc_123",
    fileName: "contract.pdf",
    displayName: "Contract review",
    description: null,
    project: null,
    mimeType: "application/pdf",
    sizeBytes: 1024,
    documentType: "CONTRACT",
    status: "EXTRACTED",
    processingRunId: null,
    uploadDate: "2026-06-17T10:00:00.000Z",
    updatedAt: "2026-06-17T10:15:00.000Z",
    rawText: null,
    contentLoaded: false,
    workspaceLoaded: false,
    pageCount: 12,
    failureReason: null,
    extraction: null,
    artifacts: [],
    chunkCount: 129,
    indexingProgress: {
      totalChunks: 129,
      indexedChunks: 129
    },
    processingState: {
      currentStage: "READY_FOR_CHECKLIST",
      stageStatus: "COMPLETED",
      progress: {
        totalChunks: 129,
        indexedChunks: 129,
        pageCount: 12,
        percent: 100
      },
      retryable: false,
      stalled: false,
      message: "Ready for checklist",
      stages: []
    },
    recentMessages: [],
    checklistRun: null,
    ...overrides
  };
}

function buildQueueHealth(): QueueHealthResponse {
  return {
    runtimeMode: "non-production",
    provider: "inngest",
    servePath: "/api/inngest",
    registeredFunctions: [],
    directLocalFallbackEnabled: true,
    fallbackBehaviors: [],
    recentFallback: null,
    status: "fallback-enabled",
    message: "Queue health available."
  };
}

beforeEach(() => {
  getCurrentUserMock.mockReset();
  getCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  getOwnedDocumentWorkspaceShellMock.mockReset();
  getOwnedDocumentWorkspaceShellMock.mockResolvedValue(buildDocument());
  getQueueHealthStatusMock.mockReset();
  getQueueHealthStatusMock.mockReturnValue(buildQueueHealth());
});

test("loads dashboard document details with a fast workspace shell", async () => {
  render(await DocumentDetailPage({
    params: Promise.resolve({ id: "doc_123" })
  }));

  expect(screen.getByTestId("document-detail-client")).toHaveTextContent("Contract review");
  expect(getOwnedDocumentWorkspaceShellMock).toHaveBeenCalledWith("doc_123", "user_123", {
    allowIndexedChunkCountFallback: false
  });
});
