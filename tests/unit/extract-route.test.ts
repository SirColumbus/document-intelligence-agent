import type { Document } from "@prisma/client";
import { POST } from "@/app/api/extract/[id]/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { isProductionRuntime, requireDatabaseUrl } from "@/lib/env";
import {
  assertDocumentCanStartProcessing,
  createDocumentProcessingRunId,
  failDocumentProcessingStage,
  getOwnedDocument,
  recordDocumentProcessingQueued
} from "@/lib/services/document-service";
import { enqueueDocumentProcessing } from "@/lib/services/processing/document-queue-service";
import { processDocument } from "@/lib/services/processing/document-processing-service";
import { recordQueueFallbackFinished, recordQueueFallbackStarted } from "@/lib/services/processing/queue-health-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body
    })
  }
}));

jest.mock("@/lib/env", () => ({
  isProductionRuntime: jest.fn(),
  requireDatabaseUrl: jest.fn()
}));

jest.mock("@/lib/auth/supabase-server", () => ({
  requireCurrentUser: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  assertDocumentCanStartProcessing: jest.fn(),
  createDocumentProcessingRunId: jest.fn(),
  failDocumentProcessingStage: jest.fn(),
  getOwnedDocument: jest.fn(),
  recordDocumentProcessingQueued: jest.fn()
}));

jest.mock("@/lib/services/processing/document-queue-service", () => ({
  enqueueDocumentProcessing: jest.fn()
}));

jest.mock("@/lib/services/processing/document-processing-service", () => ({
  processDocument: jest.fn()
}));

jest.mock("@/lib/services/processing/queue-health-service", () => ({
  recordQueueFallbackFinished: jest.fn(),
  recordQueueFallbackStarted: jest.fn()
}));

jest.mock("@/lib/services/audit-service", () => ({
  recordAuditEvent: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireDatabaseUrlMock = requireDatabaseUrl as jest.MockedFunction<typeof requireDatabaseUrl>;
const isProductionRuntimeMock = isProductionRuntime as jest.MockedFunction<typeof isProductionRuntime>;
const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const getOwnedDocumentMock = getOwnedDocument as jest.MockedFunction<typeof getOwnedDocument>;
const assertDocumentCanStartProcessingMock = assertDocumentCanStartProcessing as jest.MockedFunction<typeof assertDocumentCanStartProcessing>;
const createDocumentProcessingRunIdMock = createDocumentProcessingRunId as jest.MockedFunction<typeof createDocumentProcessingRunId>;
const failDocumentProcessingStageMock = failDocumentProcessingStage as jest.MockedFunction<typeof failDocumentProcessingStage>;
const recordDocumentProcessingQueuedMock = recordDocumentProcessingQueued as jest.MockedFunction<typeof recordDocumentProcessingQueued>;
const enqueueDocumentProcessingMock = enqueueDocumentProcessing as jest.MockedFunction<typeof enqueueDocumentProcessing>;
const processDocumentMock = processDocument as jest.MockedFunction<typeof processDocument>;
const recordQueueFallbackFinishedMock = recordQueueFallbackFinished as jest.MockedFunction<typeof recordQueueFallbackFinished>;
const recordQueueFallbackStartedMock = recordQueueFallbackStarted as jest.MockedFunction<typeof recordQueueFallbackStarted>;
const recordAuditEventMock = recordAuditEvent as jest.MockedFunction<typeof recordAuditEvent>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(documentId = "doc_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: documentId })
  };
}

function buildDocument(overrides: Partial<Document> = {}): Document {
  return {
    id: "doc_123",
    userId: "user_123",
    projectId: null,
    fileName: "contract.pdf",
    displayName: "contract.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    storagePath: "user_123/doc_123/contract.pdf",
    status: "FAILED",
    documentType: "CONTRACT",
    description: null,
    rawText: null,
    pageCount: null,
    failureReason: "Queue unavailable.",
    processingRunId: null,
    uploadRequestId: null,
    uploadCompletedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-06-22T10:00:00.000Z"),
    updatedAt: new Date("2026-06-22T10:00:00.000Z"),
    ...overrides
  };
}

beforeEach(() => {
  requireDatabaseUrlMock.mockReset();
  isProductionRuntimeMock.mockReset();
  isProductionRuntimeMock.mockReturnValue(false);
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  getOwnedDocumentMock.mockReset();
  getOwnedDocumentMock.mockResolvedValue(buildDocument());
  assertDocumentCanStartProcessingMock.mockReset();
  createDocumentProcessingRunIdMock.mockReset();
  createDocumentProcessingRunIdMock.mockReturnValue("run_123");
  failDocumentProcessingStageMock.mockReset();
  failDocumentProcessingStageMock.mockResolvedValue(undefined);
  recordDocumentProcessingQueuedMock.mockReset();
  recordDocumentProcessingQueuedMock.mockResolvedValue({
    outboxId: null
  });
  enqueueDocumentProcessingMock.mockReset();
  enqueueDocumentProcessingMock.mockResolvedValue({ documentId: "doc_123", queued: true });
  processDocumentMock.mockReset();
  processDocumentMock.mockResolvedValue({ documentId: "doc_123", status: "EXTRACTED" });
  recordQueueFallbackFinishedMock.mockReset();
  recordQueueFallbackStartedMock.mockReset();
  recordQueueFallbackStartedMock.mockReturnValue({
    documentId: "doc_123",
    route: "document.retry",
    sequence: 1,
    startedAt: "2026-06-22T10:00:00.000Z"
  });
  recordAuditEventMock.mockReset();
  recordAuditEventMock.mockResolvedValue(undefined);
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("document extraction retry route", () => {
  it("queues owned document processing and records a queue audit", async () => {
    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { data?: { documentId?: string; queued?: boolean; queueMode?: string } };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        queued: true,
        queueMode: "inngest"
      }
    });
    expect(getOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123");
    expect(assertDocumentCanStartProcessingMock).toHaveBeenCalledWith(expect.objectContaining({ id: "doc_123" }));
    expect(recordDocumentProcessingQueuedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123"
    });
    expect(enqueueDocumentProcessingMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(processDocumentMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "EXTRACTION_QUEUED",
      metadata: {
        status: "FAILED",
        queueMode: "inngest"
      }
    });
    expect(recordQueueFallbackStartedMock).not.toHaveBeenCalled();
    expect(recordQueueFallbackFinishedMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("makes local direct processing explicit when non-production queueing fails", async () => {
    enqueueDocumentProcessingMock.mockRejectedValue(new Error("queue unavailable"));

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { data?: { documentId?: string; queued?: boolean; queueMode?: string } };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        queued: false,
        queueMode: "local-direct"
      }
    });
    expect(logServerErrorMock).toHaveBeenCalledWith("Document extraction queue unavailable.", expect.any(Error), {
      documentId: "doc_123"
    });
    expect(processDocumentMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(recordQueueFallbackStartedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      route: "document.retry"
    });
    expect(recordQueueFallbackFinishedMock).toHaveBeenCalledWith({
      fallback: {
        documentId: "doc_123",
        route: "document.retry",
        sequence: 1,
        startedAt: "2026-06-22T10:00:00.000Z"
      },
      status: "completed"
    });
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "EXTRACTION_QUEUED"
    }));
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("does not report local direct processing success when processing fails", async () => {
    enqueueDocumentProcessingMock.mockRejectedValue(new Error("queue unavailable"));
    processDocumentMock.mockResolvedValue({ documentId: "doc_123", status: "FAILED" });

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      error: "Document processing did not complete. Please review the document status and retry.",
      code: "PROCESSING_FAILED"
    });
    expect(processDocumentMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      processingRunId: "run_123"
    });
    expect(recordQueueFallbackStartedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      route: "document.retry"
    });
    expect(recordQueueFallbackFinishedMock).toHaveBeenCalledWith({
      fallback: {
        documentId: "doc_123",
        route: "document.retry",
        sequence: 1,
        startedAt: "2026-06-22T10:00:00.000Z"
      },
      status: "failed"
    });
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("fails loudly when production queueing fails", async () => {
    enqueueDocumentProcessingMock.mockRejectedValue(new Error("queue unavailable"));
    isProductionRuntimeMock.mockReturnValue(true);

    const response = await POST({} as Request, routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      error: "Could not queue extraction. Please try again.",
      code: "PROCESSING_FAILED"
    });
    expect(processDocumentMock).not.toHaveBeenCalled();
    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "QUEUED",
      failureReason: "Could not queue extraction. Please try again."
    });
    expect(recordQueueFallbackStartedMock).not.toHaveBeenCalled();
    expect(recordQueueFallbackFinishedMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "EXTRACTION_QUEUED"
    }));
  });

  it("does not queue when ownership checks fail", async () => {
    getOwnedDocumentMock.mockRejectedValue(new AppError("You do not have access to this resource.", "FORBIDDEN", 403));

    const response = await POST({} as Request, routeContext());

    expect(response.status).toBe(403);
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(processDocumentMock).not.toHaveBeenCalled();
  });
});
