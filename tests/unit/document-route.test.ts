import { DELETE, GET, PATCH } from "@/app/api/documents/[id]/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import {
  archiveOwnedDocument,
  deleteOwnedDocument,
  getOwnedDocumentDetails,
  getOwnedDocumentWorkspaceSummary,
  updateOwnedDocument
} from "@/lib/services/document-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { processStorageCleanupTask } from "@/lib/services/storage-cleanup-service";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ArchivedDocument, DeletedDocument, UpdatedDocument } from "@/lib/services/document-service";
import type { DocumentDetails } from "@/types/api";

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

jest.mock("@/lib/services/document-service", () => ({
  archiveOwnedDocument: jest.fn(),
  deleteOwnedDocument: jest.fn(),
  getOwnedDocumentDetails: jest.fn(),
  getOwnedDocumentWorkspaceSummary: jest.fn(),
  updateOwnedDocument: jest.fn()
}));

jest.mock("@/lib/services/audit-service", () => ({
  recordAuditEvent: jest.fn()
}));

jest.mock("@/lib/services/storage-service", () => ({
  deletePrivateFile: jest.fn()
}));

jest.mock("@/lib/services/storage-cleanup-service", () => ({
  processStorageCleanupTask: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const archiveOwnedDocumentMock = archiveOwnedDocument as jest.MockedFunction<typeof archiveOwnedDocument>;
const deleteOwnedDocumentMock = deleteOwnedDocument as jest.MockedFunction<typeof deleteOwnedDocument>;
const getOwnedDocumentDetailsMock = getOwnedDocumentDetails as jest.MockedFunction<typeof getOwnedDocumentDetails>;
const getOwnedDocumentWorkspaceSummaryMock = getOwnedDocumentWorkspaceSummary as jest.MockedFunction<typeof getOwnedDocumentWorkspaceSummary>;
const updateOwnedDocumentMock = updateOwnedDocument as jest.MockedFunction<typeof updateOwnedDocument>;
const recordAuditEventMock = recordAuditEvent as jest.MockedFunction<typeof recordAuditEvent>;
const processStorageCleanupTaskMock = processStorageCleanupTask as jest.MockedFunction<typeof processStorageCleanupTask>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(documentId = "doc_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: documentId })
  };
}

function jsonRequest(body: unknown): Request {
  return {
    json: async () => body
  } as Request;
}

function buildDeletedDocument(overrides: Partial<DeletedDocument> = {}): DeletedDocument {
  return {
    id: "doc_123",
    userId: "user_123",
    fileName: "contract.pdf",
    mimeType: "application/pdf",
    sizeBytes: 8,
    storagePath: "user_123/doc_123/contract.pdf",
    storageCleanupTaskId: "cleanup_123",
    ...overrides
  };
}

function buildUpdatedDocument(overrides: Partial<UpdatedDocument> = {}): UpdatedDocument {
  return {
    id: "doc_123",
    userId: "user_123",
    fileName: "contract.pdf",
    displayName: "Contract review",
    description: null,
    updatedAt: new Date("2026-06-22T20:00:00.000Z"),
    ...overrides
  };
}

function buildArchivedDocument(overrides: Partial<ArchivedDocument> = {}): ArchivedDocument {
  return {
    id: "doc_123",
    userId: "user_123",
    fileName: "contract.pdf",
    mimeType: "application/pdf",
    sizeBytes: 8,
    storagePath: "user_123/doc_123/contract.pdf",
    archivedAt: new Date("2026-06-22T20:00:00.000Z"),
    ...overrides
  };
}

function buildDocumentDetails(overrides: Partial<DocumentDetails> = {}): DocumentDetails {
  return {
    id: "doc_123",
    fileName: "contract.pdf",
    displayName: "Contract review",
    description: null,
    project: null,
    mimeType: "application/pdf",
    sizeBytes: 8,
    documentType: "CONTRACT",
    status: "PROCESSING",
    processingRunId: "run_123",
    uploadDate: "2026-06-22T10:00:00.000Z",
    updatedAt: "2026-06-22T10:01:00.000Z",
    rawText: null,
    contentLoaded: true,
    workspaceLoaded: true,
    pageCount: null,
    failureReason: null,
    extraction: null,
    artifacts: [],
    chunkCount: 0,
    indexingProgress: {
      totalChunks: 0,
      indexedChunks: 0
    },
    processingState: {
      currentStage: "TEXT_EXTRACTION",
      stageStatus: "RUNNING",
      progress: {
        totalChunks: 0,
        indexedChunks: 0,
        pageCount: null,
        percent: 0
      },
      retryable: false,
      stalled: false,
      message: "Extracting text",
      stages: [
        {
          stage: "TEXT_EXTRACTION",
          status: "RUNNING",
          startedAt: "2026-06-22T10:00:30.000Z",
          completedAt: null,
          failedAt: null,
          heartbeatAt: "2026-06-22T10:00:30.000Z",
          updatedAt: "2026-06-22T10:00:30.000Z",
          metrics: {},
          failureReason: null
        }
      ]
    },
    recentMessages: [],
    checklistRun: null,
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  archiveOwnedDocumentMock.mockReset();
  archiveOwnedDocumentMock.mockResolvedValue(buildArchivedDocument());
  deleteOwnedDocumentMock.mockReset();
  deleteOwnedDocumentMock.mockResolvedValue(buildDeletedDocument());
  getOwnedDocumentDetailsMock.mockReset();
  getOwnedDocumentDetailsMock.mockResolvedValue(buildDocumentDetails());
  getOwnedDocumentWorkspaceSummaryMock.mockReset();
  getOwnedDocumentWorkspaceSummaryMock.mockResolvedValue(buildDocumentDetails({
    rawText: null,
    contentLoaded: false,
    workspaceLoaded: true
  }));
  updateOwnedDocumentMock.mockReset();
  updateOwnedDocumentMock.mockResolvedValue(buildUpdatedDocument());
  recordAuditEventMock.mockReset();
  recordAuditEventMock.mockResolvedValue(undefined);
  processStorageCleanupTaskMock.mockReset();
  processStorageCleanupTaskMock.mockResolvedValue({
    taskId: "cleanup_123",
    storagePath: "user_123/doc_123/contract.pdf",
    completed: true,
    attempts: 1,
    status: "COMPLETED"
  });
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("document GET route", () => {
  it("returns the owned full document response with typed processing state", async () => {
    const response = await GET({ url: "http://localhost/api/documents/doc_123" } as Request, routeContext());
    const body = (await response.json()) as { data?: DocumentDetails };

    expect(response.status).toBe(200);
    expect(getOwnedDocumentDetailsMock).toHaveBeenCalledWith("doc_123", "user_123");
    expect(getOwnedDocumentWorkspaceSummaryMock).not.toHaveBeenCalled();
    expect(body.data?.processingState).toMatchObject({
      currentStage: "TEXT_EXTRACTION",
      stageStatus: "RUNNING",
      retryable: false,
      stalled: false,
      message: "Extracting text"
    });
  });

  it("returns the owned summary view without loading raw document text", async () => {
    const response = await GET({ url: "http://localhost/api/documents/doc_123?view=summary" } as Request, routeContext());
    const body = (await response.json()) as { data?: DocumentDetails };

    expect(response.status).toBe(200);
    expect(getOwnedDocumentWorkspaceSummaryMock).toHaveBeenCalledWith("doc_123", "user_123");
    expect(getOwnedDocumentDetailsMock).not.toHaveBeenCalled();
    expect(body.data).toMatchObject({
      id: "doc_123",
      rawText: null,
      contentLoaded: false,
      processingState: expect.objectContaining({
        currentStage: "TEXT_EXTRACTION",
        stageStatus: "RUNNING"
      })
    });
  });
});

describe("document PATCH route", () => {
  it("updates owned document metadata with the document action", async () => {
    updateOwnedDocumentMock.mockResolvedValue(buildUpdatedDocument({
      displayName: "Updated document",
      description: "Renewal note"
    }));

    const response = await PATCH(
      jsonRequest({
        action: "updateDocument",
        displayName: "Updated document",
        description: " Renewal note "
      }),
      routeContext()
    );
    const body = (await response.json()) as { data?: { documentId?: string; displayName?: string; description?: string | null } };

    expect(response.status).toBe(200);
    expect(updateOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123", {
      displayName: "Updated document",
      description: "Renewal note"
    });
    expect(body.data).toMatchObject({
      documentId: "doc_123",
      displayName: "Updated document",
      description: "Renewal note"
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("archives an owned document with the document action", async () => {
    const response = await PATCH(
      jsonRequest({
        action: "archiveDocument"
      }),
      routeContext()
    );
    const body = (await response.json()) as { data?: { documentId?: string; archived?: boolean; archivedAt?: string } };

    expect(response.status).toBe(200);
    expect(archiveOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123");
    expect(body.data).toEqual({
      documentId: "doc_123",
      archived: true,
      archivedAt: "2026-06-22T20:00:00.000Z"
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("accepts legacy pipeline action aliases during the API transition", async () => {
    await expect(
      PATCH(
        jsonRequest({
          action: "updatePipeline",
          displayName: "Legacy update",
          description: null
        }),
        routeContext()
      )
    ).resolves.toMatchObject({ status: 200 });

    await expect(
      PATCH(
        jsonRequest({
          action: "archivePipeline"
        }),
        routeContext()
      )
    ).resolves.toMatchObject({ status: 200 });

    expect(updateOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123", {
      displayName: "Legacy update",
      description: null
    });
    expect(archiveOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123");
  });
});

describe("document DELETE route", () => {
  it("deletes the owned database row before processing durable storage cleanup", async () => {
    const response = await DELETE({} as Request, routeContext());
    const body = (await response.json()) as { data?: { documentId?: string; deleted?: boolean } };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        deleted: true
      }
    });
    expect(deleteOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123");
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      action: "DOCUMENT_DELETED",
      metadata: {
        deletedDocumentId: "doc_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8
      }
    });
    expect(processStorageCleanupTaskMock).toHaveBeenCalledWith("cleanup_123");
    expect(deleteOwnedDocumentMock.mock.invocationCallOrder[0]).toBeLessThan(processStorageCleanupTaskMock.mock.invocationCallOrder[0]);
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("does not clean up storage when the durable database delete fails", async () => {
    deleteOwnedDocumentMock.mockRejectedValue(new AppError("Could not delete document.", "INTERNAL_ERROR", 500));

    const response = await DELETE({} as Request, routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      error: "Could not delete document.",
      code: "INTERNAL_ERROR"
    });
    expect(processStorageCleanupTaskMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
  });

  it("returns success and logs safely when post-delete storage cleanup is deferred", async () => {
    processStorageCleanupTaskMock.mockResolvedValue({
      taskId: "cleanup_123",
      storagePath: "user_123/doc_123/contract.pdf",
      completed: false,
      attempts: 1,
      status: "PENDING",
      errorMessage: "Could not delete stored file. Please try again."
    });

    const response = await DELETE({} as Request, routeContext());
    const body = (await response.json()) as { data?: { documentId?: string; deleted?: boolean } };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        deleted: true
      }
    });
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Document storage cleanup deferred for retry.",
      expect.any(Error),
      {
        documentId: "doc_123",
        storageCleanupTaskId: "cleanup_123"
      }
    );
  });

  it("returns success and logs safely when the cleanup task runner fails", async () => {
    processStorageCleanupTaskMock.mockRejectedValue(new AppError("Could not update cleanup task.", "INTERNAL_ERROR", 500));

    const response = await DELETE({} as Request, routeContext());
    const body = (await response.json()) as { data?: { documentId?: string; deleted?: boolean } };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        deleted: true
      }
    });
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Document storage cleanup task failed after database deletion.",
      expect.any(AppError),
      {
        documentId: "doc_123",
        storageCleanupTaskId: "cleanup_123"
      }
    );
  });

  it("skips storage cleanup when the delete transaction did not create a cleanup task", async () => {
    deleteOwnedDocumentMock.mockResolvedValue(buildDeletedDocument({ storagePath: "pending", storageCleanupTaskId: null }));

    const response = await DELETE({} as Request, routeContext());

    expect(response.status).toBe(200);
    expect(processStorageCleanupTaskMock).not.toHaveBeenCalled();
  });
});
