import { POST } from "@/app/api/documents/upload/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import {
  claimFailedUploadDocumentForRetry,
  createDocument,
  createDocumentProcessingRunId,
  failDocumentProcessingStage,
  findDocumentByUploadRequestId,
  markDocumentFailed,
  recordDocumentProcessingQueued
} from "@/lib/services/document-service";
import { DOCUMENT_QUEUE_FAILURE_REASON, enqueueDocumentProcessing } from "@/lib/services/processing/document-queue-service";
import { FILE_UPLOAD_FAILURE_REASON, deletePrivateFile, storePrivateFile } from "@/lib/services/storage-service";
import { addOwnedDocumentToProject, validateOwnedProjectId } from "@/lib/services/project-service";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { getPrisma } from "@/lib/server/prisma";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import { MAX_PIPELINE_NAME_LENGTH, MAX_UPLOAD_BYTES } from "@/lib/constants";
import type { Document } from "@prisma/client";

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body
    })
  }
}));

jest.mock("@/lib/env", () => ({
  requireDatabaseUrl: jest.fn(),
  requireSupabaseStorageConfig: jest.fn()
}));

jest.mock("@/lib/auth/supabase-server", () => ({
  requireCurrentUser: jest.fn()
}));

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  claimFailedUploadDocumentForRetry: jest.fn(),
  createDocumentProcessingRunId: jest.fn(),
  createDocument: jest.fn(),
  findDocumentByUploadRequestId: jest.fn(),
  failDocumentProcessingStage: jest.fn(),
  markDocumentFailed: jest.fn(),
  recordDocumentProcessingQueued: jest.fn()
}));

jest.mock("@/lib/services/processing/document-queue-service", () => ({
  DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME: "document/process.requested",
  DOCUMENT_QUEUE_FAILURE_REASON: "Document processing could not be queued. Please try again.",
  enqueueDocumentProcessing: jest.fn(),
  requestDocumentProcessingQueueOutboxDispatch: jest.fn()
}));

jest.mock("@/lib/services/storage-service", () => ({
  deletePrivateFile: jest.fn(),
  FILE_UPLOAD_FAILURE_REASON: "File upload failed. Please try again.",
  storePrivateFile: jest.fn()
}));

jest.mock("@/lib/services/project-service", () => ({
  addOwnedDocumentToProject: jest.fn(),
  validateOwnedProjectId: jest.fn()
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

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const claimFailedUploadDocumentForRetryMock = claimFailedUploadDocumentForRetry as jest.MockedFunction<typeof claimFailedUploadDocumentForRetry>;
const createDocumentMock = createDocument as jest.MockedFunction<typeof createDocument>;
const createDocumentProcessingRunIdMock = createDocumentProcessingRunId as jest.MockedFunction<typeof createDocumentProcessingRunId>;
const findDocumentByUploadRequestIdMock = findDocumentByUploadRequestId as jest.MockedFunction<typeof findDocumentByUploadRequestId>;
const failDocumentProcessingStageMock = failDocumentProcessingStage as jest.MockedFunction<typeof failDocumentProcessingStage>;
const markDocumentFailedMock = markDocumentFailed as jest.MockedFunction<typeof markDocumentFailed>;
const recordDocumentProcessingQueuedMock = recordDocumentProcessingQueued as jest.MockedFunction<typeof recordDocumentProcessingQueued>;
const enqueueDocumentProcessingMock = enqueueDocumentProcessing as jest.MockedFunction<typeof enqueueDocumentProcessing>;
const deletePrivateFileMock = deletePrivateFile as jest.MockedFunction<typeof deletePrivateFile>;
const storePrivateFileMock = storePrivateFile as jest.MockedFunction<typeof storePrivateFile>;
const addOwnedDocumentToProjectMock = addOwnedDocumentToProject as jest.MockedFunction<typeof addOwnedDocumentToProject>;
const validateOwnedProjectIdMock = validateOwnedProjectId as jest.MockedFunction<typeof validateOwnedProjectId>;
const recordAuditEventMock = recordAuditEvent as jest.MockedFunction<typeof recordAuditEvent>;
const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function createUploadRequest(formData: FormData): Request {
  return {
    formData: async () => formData
  } as Request;
}

function appendValidFile(formData: FormData): void {
  formData.append("file", new File(["contract"], "contract.pdf", { type: "application/pdf" }));
}

function buildDocument(overrides: Partial<Document> = {}): Document {
  return {
    id: "doc_123",
    userId: "user_123",
    projectId: null,
    fileName: "contract.pdf",
    displayName: "contract.pdf",
    mimeType: "application/pdf",
    sizeBytes: 8,
    storagePath: "pending",
    status: "PENDING",
    documentType: "UNKNOWN",
    description: null,
    rawText: null,
    pageCount: null,
    failureReason: null,
    processingRunId: null,
    uploadRequestId: null,
    uploadCompletedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-06-17T00:00:00.000Z"),
    updatedAt: new Date("2026-06-17T00:00:00.000Z"),
    ...overrides
  };
}

function mockPrismaDocumentUpdate(documentUpdateMock: jest.Mock): void {
  getPrismaMock.mockReturnValue({
    document: {
      update: documentUpdateMock
    }
  } as unknown as ReturnType<typeof getPrisma>);
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  claimFailedUploadDocumentForRetryMock.mockReset();
  claimFailedUploadDocumentForRetryMock.mockResolvedValue(null);
  createDocumentProcessingRunIdMock.mockReset();
  createDocumentProcessingRunIdMock.mockReturnValue("run_123");
  createDocumentMock.mockReset();
  findDocumentByUploadRequestIdMock.mockReset();
  findDocumentByUploadRequestIdMock.mockResolvedValue(null);
  failDocumentProcessingStageMock.mockReset();
  failDocumentProcessingStageMock.mockResolvedValue(undefined);
  markDocumentFailedMock.mockReset();
  recordDocumentProcessingQueuedMock.mockReset();
  recordDocumentProcessingQueuedMock.mockResolvedValue({
    outboxId: null
  });
  enqueueDocumentProcessingMock.mockReset();
  deletePrivateFileMock.mockReset();
  storePrivateFileMock.mockReset();
  addOwnedDocumentToProjectMock.mockReset();
  addOwnedDocumentToProjectMock.mockResolvedValue({
    id: "membership_123",
    projectId: "project_123",
    documentId: "doc_123",
    userId: "user_123",
    addedBy: "user_123",
    createdAt: new Date("2026-06-17T00:00:00.000Z"),
    updatedAt: new Date("2026-06-17T00:00:00.000Z")
  });
  validateOwnedProjectIdMock.mockReset();
  validateOwnedProjectIdMock.mockResolvedValue(null);
  recordAuditEventMock.mockReset();
  getPrismaMock.mockReset();
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("upload route validation", () => {
  it.each([
    {
      name: "missing file",
      buildFormData: () => new FormData(),
      expectedError: "A document file is required."
    },
    {
      name: "unsupported MIME type",
      buildFormData: () => {
        const formData = new FormData();
        formData.append("file", new File(["notes"], "notes.pdf", { type: "text/plain" }));
        return formData;
      },
      expectedError: "Unsupported file type."
    },
    {
      name: "unsupported extension",
      buildFormData: () => {
        const formData = new FormData();
        formData.append("file", new File(["notes"], "notes.txt", { type: "application/pdf" }));
        return formData;
      },
      expectedError: "Unsupported file extension."
    },
    {
      name: "oversized file",
      buildFormData: () => {
        const formData = new FormData();
        formData.append("file", new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "large.pdf", { type: "application/pdf" }));
        return formData;
      },
      expectedError: "File must be 20MB or smaller."
    },
    {
      name: "invalid name",
      buildFormData: () => {
        const formData = new FormData();
        appendValidFile(formData);
        formData.append("displayName", "");
        return formData;
      },
      expectedError: "Document name is required."
    },
    {
      name: "overlong name",
      buildFormData: () => {
        const formData = new FormData();
        appendValidFile(formData);
        formData.append("documentName", "x".repeat(MAX_PIPELINE_NAME_LENGTH + 1));
        return formData;
      },
      expectedError: "Document name must be 50 characters or fewer."
    },
    {
      name: "invalid document type hint",
      buildFormData: () => {
        const formData = new FormData();
        appendValidFile(formData);
        formData.append("documentType", "UNKNOWN");
        return formData;
      },
      expectedError: "Unsupported document type."
    },
    {
      name: "invalid description",
      buildFormData: () => {
        const formData = new FormData();
        appendValidFile(formData);
        formData.append("description", "x".repeat(501));
        return formData;
      },
      expectedError: "Description must be 500 characters or fewer."
    },
    {
      name: "invalid upload request id",
      buildFormData: () => {
        const formData = new FormData();
        appendValidFile(formData);
        formData.append("uploadRequestId", "not valid!");
        return formData;
      },
      expectedError: "Upload request id is invalid."
    }
  ])("returns 400 and does not create or store files for $name", async ({ buildFormData, expectedError }) => {
    const response = await POST(createUploadRequest(buildFormData()));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: expectedError,
      code: "BAD_REQUEST"
    });
    expect(getPrismaMock).not.toHaveBeenCalled();
    expect(validateOwnedProjectIdMock).not.toHaveBeenCalled();
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).not.toHaveBeenCalled();
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
  });
});

describe("upload route document record creation", () => {
  it("keeps existing no-project intake compatible and skips project membership", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("pipelineName", "Standalone review");

    createDocumentMock.mockResolvedValue(
      buildDocument({
        displayName: "Standalone review"
      })
    );
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        displayName: "Standalone review",
        storagePath: "user_123/doc_123/contract.pdf"
      })
    );
    mockPrismaDocumentUpdate(documentUpdateMock);
    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as {
      data?: {
        documentId?: string;
        processingRunId?: string | null;
        status?: string;
        queued?: boolean;
        queueMode?: string;
      };
    };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        status: "PENDING",
        processingRunId: "run_123",
        queued: true,
        queueMode: "outbox"
      }
    });
    expect(validateOwnedProjectIdMock).toHaveBeenCalledWith(null, "user_123");
    expect(createDocumentMock).toHaveBeenCalledWith({
      userId: "user_123",
      fileName: "contract.pdf",
      displayName: "Standalone review",
      mimeType: "application/pdf",
      sizeBytes: 8,
      storagePath: "pending",
      documentType: "UNKNOWN",
      description: null,
      uploadRequestId: null
    });
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_123",
        documentId: "doc_123",
        fileName: "contract.pdf"
      })
    );
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PENDING",
        failureReason: null
      }
    });
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        uploadCompletedAt: expect.any(Date)
      }
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "DOCUMENT_UPLOADED",
      metadata: {
        documentId: "doc_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        documentTypeHint: "UNKNOWN",
        projectId: null
      }
    });
    expect(recordDocumentProcessingQueuedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      dispatch: {
        userId: "user_123",
        eventName: "document/process.requested"
      }
    });
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("prefers document-named fields when legacy upload fields are also present", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("pipelineName", "Legacy review");
    formData.append("pipelineDescription", "Legacy description");
    formData.append("displayName", "Document review");
    formData.append("description", " Document description ");

    createDocumentMock.mockResolvedValue(
      buildDocument({
        displayName: "Document review",
        description: "Document description"
      })
    );
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        displayName: "Document review",
        description: "Document description",
        storagePath: "user_123/doc_123/contract.pdf"
      })
    );
    mockPrismaDocumentUpdate(documentUpdateMock);
    const response = await POST(createUploadRequest(formData));

    expect(response.status).toBe(200);
    expect(createDocumentMock).toHaveBeenCalledWith(expect.objectContaining({
      displayName: "Document review",
      description: "Document description"
    }));
  });

  it("creates a pending document before storage and persists the storage path after upload", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("displayName", "Signed contract");
    formData.append("description", " Customer agreement ");
    formData.append("documentType", "AUTO");
    formData.append("projectId", "project_123");

    validateOwnedProjectIdMock.mockResolvedValue("project_123");
    createDocumentMock.mockResolvedValue(
      buildDocument({
        projectId: "project_123",
        displayName: "Signed contract",
        description: "Customer agreement"
      })
    );
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        projectId: "project_123",
        displayName: "Signed contract",
        description: "Customer agreement",
        storagePath: "user_123/doc_123/contract.pdf"
      })
    );
    mockPrismaDocumentUpdate(documentUpdateMock);
    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as {
      data?: {
        documentId?: string;
        processingRunId?: string | null;
        status?: string;
        queued?: boolean;
        queueMode?: string;
      };
    };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        status: "PENDING",
        processingRunId: "run_123",
        queued: true,
        queueMode: "outbox"
      }
    });
    expect(validateOwnedProjectIdMock).toHaveBeenCalledWith("project_123", "user_123");
    expect(createDocumentMock).toHaveBeenCalledWith({
      userId: "user_123",
      fileName: "contract.pdf",
      displayName: "Signed contract",
      mimeType: "application/pdf",
      sizeBytes: 8,
      storagePath: "pending",
      documentType: "UNKNOWN",
      description: "Customer agreement",
      uploadRequestId: null
    });
    expect(addOwnedDocumentToProjectMock).toHaveBeenCalledWith({
      projectId: "project_123",
      documentId: "doc_123",
      userId: "user_123",
      addedBy: "user_123"
    });
    expect(storePrivateFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_123",
        documentId: "doc_123",
        fileName: "contract.pdf"
      })
    );
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PENDING",
        failureReason: null
      }
    });
    expect(storePrivateFileMock.mock.invocationCallOrder[0]!).toBeLessThan(documentUpdateMock.mock.invocationCallOrder[0]!);
    expect(documentUpdateMock.mock.invocationCallOrder[0]!).toBeLessThan(
      addOwnedDocumentToProjectMock.mock.invocationCallOrder[0]!
    );
    expect(recordDocumentProcessingQueuedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      dispatch: {
        userId: "user_123",
        eventName: "document/process.requested"
      }
    });
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "DOCUMENT_UPLOADED",
      metadata: {
        documentId: "doc_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        documentTypeHint: "UNKNOWN",
        projectId: "project_123"
      }
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith({
      userId: "user_123",
      documentId: "doc_123",
      action: "EXTRACTION_QUEUED",
      metadata: {
        status: "PENDING",
        queuedFrom: "upload",
        queueMode: "outbox"
      }
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("persists an upload request id for idempotent document creation", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("uploadRequestId", "upload_req_123");

    createDocumentMock.mockResolvedValue(
      buildDocument({
        uploadRequestId: "upload_req_123"
      })
    );
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        uploadRequestId: "upload_req_123"
      })
    );
    mockPrismaDocumentUpdate(documentUpdateMock);
    const response = await POST(createUploadRequest(formData));

    expect(response.status).toBe(200);
    expect(findDocumentByUploadRequestIdMock).toHaveBeenCalledWith({
      userId: "user_123",
      uploadRequestId: "upload_req_123"
    });
    expect(createDocumentMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user_123",
      uploadRequestId: "upload_req_123"
    }));
  });

  it("returns an existing user-scoped upload request without creating a duplicate document", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("uploadRequestId", "upload_req_123");
    findDocumentByUploadRequestIdMock.mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        uploadRequestId: "upload_req_123",
        uploadCompletedAt: new Date("2026-06-17T00:01:00.000Z")
      })
    );

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as {
      data?: {
        documentId?: string;
        processingRunId?: string | null;
        status?: string;
        queued?: boolean;
        queueMode?: string;
      };
    };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        status: "PENDING",
        processingRunId: null,
        queued: true,
        queueMode: "outbox"
      }
    });
    expect(findDocumentByUploadRequestIdMock).toHaveBeenCalledWith({
      userId: "user_123",
      uploadRequestId: "upload_req_123"
    });
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).not.toHaveBeenCalled();
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
  });

  it("rejects an idempotent replay when the request payload changed", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("displayName", "Changed name");
    formData.append("uploadRequestId", "upload_req_123");
    findDocumentByUploadRequestIdMock.mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        uploadRequestId: "upload_req_123",
        uploadCompletedAt: new Date("2026-06-17T00:01:00.000Z")
      })
    );

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(409);
    expect(body).toMatchObject({
      error: "Upload request does not match the original upload.",
      code: "CONFLICT"
    });
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).not.toHaveBeenCalled();
  });

  it("returns a controlled in-progress response for a duplicate request still being stored", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("uploadRequestId", "upload_req_123");
    findDocumentByUploadRequestIdMock.mockResolvedValue(
      buildDocument({
        storagePath: "pending",
        uploadRequestId: "upload_req_123"
      })
    );

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(409);
    expect(body).toMatchObject({
      error: "Upload is already in progress. Please wait.",
      code: "CONFLICT"
    });
    expect(claimFailedUploadDocumentForRetryMock).toHaveBeenCalledWith({
      userId: "user_123",
      uploadRequestId: "upload_req_123",
      failureReason: FILE_UPLOAD_FAILURE_REASON
    });
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).not.toHaveBeenCalled();
  });

  it("does not treat a stored but incomplete upload request as complete", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("uploadRequestId", "upload_req_123");
    findDocumentByUploadRequestIdMock.mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        uploadRequestId: "upload_req_123",
        uploadCompletedAt: null
      })
    );

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(409);
    expect(body).toMatchObject({
      error: "Upload is already in progress. Please wait.",
      code: "CONFLICT"
    });
    expect(claimFailedUploadDocumentForRetryMock).toHaveBeenCalledWith({
      userId: "user_123",
      uploadRequestId: "upload_req_123",
      failureReason: FILE_UPLOAD_FAILURE_REASON
    });
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).not.toHaveBeenCalled();
  });

  it("reuses a failed pending upload request instead of creating a duplicate document", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("uploadRequestId", "upload_req_123");
    const failedPendingDocument = buildDocument({
      status: "FAILED",
      storagePath: "pending",
      failureReason: FILE_UPLOAD_FAILURE_REASON,
      uploadRequestId: "upload_req_123"
    });
    findDocumentByUploadRequestIdMock.mockResolvedValue(failedPendingDocument);
    claimFailedUploadDocumentForRetryMock.mockResolvedValue(
      buildDocument({
        storagePath: "pending",
        uploadRequestId: "upload_req_123"
      })
    );
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        uploadRequestId: "upload_req_123"
      })
    );
    mockPrismaDocumentUpdate(documentUpdateMock);
    const response = await POST(createUploadRequest(formData));

    expect(response.status).toBe(200);
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user_123",
      documentId: "doc_123",
      fileName: "contract.pdf"
    }));
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PENDING",
        failureReason: null
      }
    });
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        uploadCompletedAt: expect.any(Date)
      }
    });
    expect(recordDocumentProcessingQueuedMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      dispatch: {
        userId: "user_123",
        eventName: "document/process.requested"
      }
    });
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
  });

  it("rejects non-owned projects before creating a private document", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("projectId", "project_456");

    validateOwnedProjectIdMock.mockRejectedValue(new AppError("Selected project was not found.", "BAD_REQUEST", 400));

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Selected project was not found.",
      code: "BAD_REQUEST"
    });
    expect(validateOwnedProjectIdMock).toHaveBeenCalledWith("project_456", "user_123");
    expect(createDocumentMock).not.toHaveBeenCalled();
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(storePrivateFileMock).not.toHaveBeenCalled();
  });

  it("cleans up the stored private file and does not queue processing when project linkage fails after upload", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("projectId", "project_123");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf"
      })
    );

    validateOwnedProjectIdMock.mockResolvedValue("project_123");
    createDocumentMock.mockResolvedValue(buildDocument());
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    deletePrivateFileMock.mockResolvedValue();
    addOwnedDocumentToProjectMock.mockRejectedValue(new AppError("Project document membership", "NOT_FOUND", 404));
    mockPrismaDocumentUpdate(documentUpdateMock);

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(404);
    expect(body).toMatchObject({
      error: "Project document membership",
      code: "NOT_FOUND"
    });
    expect(validateOwnedProjectIdMock).toHaveBeenCalledWith("project_123", "user_123");
    expect(storePrivateFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_123",
        documentId: "doc_123",
        fileName: "contract.pdf"
      })
    );
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PENDING",
        failureReason: null
      }
    });
    expect(documentUpdateMock.mock.invocationCallOrder[0]!).toBeLessThan(
      addOwnedDocumentToProjectMock.mock.invocationCallOrder[0]!
    );
    expect(deletePrivateFileMock).toHaveBeenCalledWith("user_123/doc_123/contract.pdf");
    expect(markDocumentFailedMock).toHaveBeenCalledWith("doc_123", FILE_UPLOAD_FAILURE_REASON, "pending");
    expect(recordDocumentProcessingQueuedMock).not.toHaveBeenCalled();
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("cleans up storage and leaves an idempotent upload retryable when the upload audit fails", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    formData.append("uploadRequestId", "upload_req_123");
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        uploadRequestId: "upload_req_123"
      })
    );

    createDocumentMock.mockResolvedValue(buildDocument({ uploadRequestId: "upload_req_123" }));
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    deletePrivateFileMock.mockResolvedValue();
    recordAuditEventMock.mockRejectedValueOnce(new Error("audit unavailable"));
    mockPrismaDocumentUpdate(documentUpdateMock);

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      error: "Something went wrong. Please try again.",
      code: "INTERNAL_ERROR"
    });
    expect(deletePrivateFileMock).toHaveBeenCalledWith("user_123/doc_123/contract.pdf");
    expect(markDocumentFailedMock).toHaveBeenCalledWith("doc_123", FILE_UPLOAD_FAILURE_REASON, "pending");
    expect(recordDocumentProcessingQueuedMock).not.toHaveBeenCalled();
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns a failed document create response when processing cannot be queued after storage", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    const documentUpdateMock = jest.fn().mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf"
      })
    );

    createDocumentMock.mockResolvedValue(buildDocument());
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    mockPrismaDocumentUpdate(documentUpdateMock);
    recordDocumentProcessingQueuedMock.mockRejectedValue(new Error("queue unavailable"));
    markDocumentFailedMock.mockResolvedValue(
      buildDocument({
        storagePath: "user_123/doc_123/contract.pdf",
        status: "FAILED",
        failureReason: DOCUMENT_QUEUE_FAILURE_REASON
      })
    );

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as {
      data?: {
        documentId?: string;
        processingRunId?: string | null;
        status?: string;
        queued?: boolean;
        queueMode?: string;
        failureReason?: string | null;
      };
    };

    expect(response.status).toBe(200);
    expect(body).toEqual({
      data: {
        documentId: "doc_123",
        status: "FAILED",
        processingRunId: "run_123",
        queued: false,
        queueMode: "failed",
        failureReason: DOCUMENT_QUEUE_FAILURE_REASON
      }
    });
    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "QUEUED",
      failureReason: DOCUMENT_QUEUE_FAILURE_REASON
    });
    expect(markDocumentFailedMock).toHaveBeenCalledWith("doc_123", DOCUMENT_QUEUE_FAILURE_REASON);
    expect(documentUpdateMock).toHaveBeenCalledWith({
      where: { id: "doc_123" },
      data: {
        uploadCompletedAt: expect.any(Date)
      }
    });
    expect(logServerErrorMock).toHaveBeenCalledWith("Document processing queue request could not be recorded.", expect.any(Error), {
      documentId: "doc_123"
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "EXTRACTION_QUEUED"
    }));
  });
});

describe("upload route private storage failure", () => {
  it("marks the pending document failed and returns a clean upload error", async () => {
    const formData = new FormData();
    appendValidFile(formData);

    createDocumentMock.mockResolvedValue(buildDocument());
    storePrivateFileMock.mockRejectedValue(new AppError(FILE_UPLOAD_FAILURE_REASON, "PROCESSING_FAILED", 500));

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      error: FILE_UPLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED"
    });
    expect(storePrivateFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_123",
        documentId: "doc_123",
        fileName: "contract.pdf"
      })
    );
    expect(markDocumentFailedMock).toHaveBeenCalledWith("doc_123", FILE_UPLOAD_FAILURE_REASON);
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
    expect(logServerErrorMock).toHaveBeenCalledWith("Document upload failed.", expect.any(AppError));
  });

  it("deletes a stored file when persisting the storage path fails", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    const documentUpdateMock = jest.fn().mockRejectedValue(new Error("database unavailable"));

    createDocumentMock.mockResolvedValue(buildDocument());
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    deletePrivateFileMock.mockResolvedValue();
    mockPrismaDocumentUpdate(documentUpdateMock);

    const response = await POST(createUploadRequest(formData));
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      error: "Something went wrong. Please try again.",
      code: "INTERNAL_ERROR"
    });
    expect(deletePrivateFileMock).toHaveBeenCalledWith("user_123/doc_123/contract.pdf");
    expect(markDocumentFailedMock).toHaveBeenCalledWith("doc_123", FILE_UPLOAD_FAILURE_REASON, "pending");
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
  });

  it("preserves the storage path on the failed document when cleanup after DB failure fails", async () => {
    const formData = new FormData();
    appendValidFile(formData);
    const documentUpdateMock = jest.fn().mockRejectedValue(new Error("database unavailable"));
    const cleanupError = new AppError("Could not delete stored file. Please try again.", "PROCESSING_FAILED", 500);

    createDocumentMock.mockResolvedValue(buildDocument());
    storePrivateFileMock.mockResolvedValue("user_123/doc_123/contract.pdf");
    deletePrivateFileMock.mockRejectedValue(cleanupError);
    mockPrismaDocumentUpdate(documentUpdateMock);

    const response = await POST(createUploadRequest(formData));

    expect(response.status).toBe(500);
    expect(deletePrivateFileMock).toHaveBeenCalledWith("user_123/doc_123/contract.pdf");
    expect(markDocumentFailedMock).toHaveBeenCalledWith(
      "doc_123",
      FILE_UPLOAD_FAILURE_REASON,
      "user_123/doc_123/contract.pdf"
    );
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Could not clean up uploaded file after failed document upload.",
      cleanupError,
      { documentId: "doc_123" }
    );
    expect(enqueueDocumentProcessingMock).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
  });
});
