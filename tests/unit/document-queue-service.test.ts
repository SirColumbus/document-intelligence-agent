import { inngest, type DocumentProcessingOutboxDispatchRequestedEvent, type ProcessDocumentEvent } from "@/inngest/client";
import { getPrisma } from "@/lib/server/prisma";
import { logServerError } from "@/lib/server/logger";
import { failDocumentProcessingStage, markDocumentFailed } from "@/lib/services/document-service";
import {
  DOCUMENT_PROCESSING_OUTBOX_DISPATCH_REQUESTED_EVENT_NAME,
  DOCUMENT_PROCESSING_QUEUE_OUTBOX_DEFAULT_BATCH_SIZE,
  DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS,
  DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME,
  DOCUMENT_QUEUE_FAILURE_REASON,
  processDocumentProcessingQueueOutboxEntry,
  processPendingDocumentProcessingQueueOutbox,
  requestDocumentProcessingQueueOutboxDispatch
} from "@/lib/services/processing/document-queue-service";

jest.mock("@/inngest/client", () => ({
  inngest: {
    send: jest.fn()
  }
}));

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  failDocumentProcessingStage: jest.fn(),
  markDocumentFailed: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const inngestSendMock = inngest.send as unknown as jest.MockedFunction<
  (event: DocumentProcessingOutboxDispatchRequestedEvent | ProcessDocumentEvent) => Promise<void>
>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const failDocumentProcessingStageMock = failDocumentProcessingStage as jest.MockedFunction<typeof failDocumentProcessingStage>;
const markDocumentFailedMock = markDocumentFailed as jest.MockedFunction<typeof markDocumentFailed>;

function buildOutbox(overrides: Partial<{
  id: string;
  documentId: string;
  userId: string;
  processingRunId: string;
  eventName: string;
  attempts: number;
}> = {}) {
  return {
    id: "outbox_123",
    documentId: "doc_123",
    userId: "user_123",
    processingRunId: "run_123",
    eventName: DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME,
    attempts: 0,
    ...overrides
  };
}

function mockOutboxClient(overrides: {
  findUnique?: jest.Mock;
  updateMany?: jest.Mock;
  update?: jest.Mock;
  findMany?: jest.Mock;
}) {
  const documentProcessingQueueOutbox = {
    findUnique: overrides.findUnique ?? jest.fn(),
    updateMany: overrides.updateMany ?? jest.fn(),
    update: overrides.update ?? jest.fn(),
    findMany: overrides.findMany ?? jest.fn()
  };

  getPrismaMock.mockReturnValue({
    documentProcessingQueueOutbox
  } as unknown as ReturnType<typeof getPrisma>);

  return documentProcessingQueueOutbox;
}

beforeEach(() => {
  getPrismaMock.mockReset();
  inngestSendMock.mockReset();
  inngestSendMock.mockResolvedValue(undefined);
  logServerErrorMock.mockReset();
  failDocumentProcessingStageMock.mockReset();
  failDocumentProcessingStageMock.mockResolvedValue(undefined);
  markDocumentFailedMock.mockReset();
});

describe("requestDocumentProcessingQueueOutboxDispatch", () => {
  it("sends a lightweight outbox wake event", async () => {
    await expect(requestDocumentProcessingQueueOutboxDispatch({
      outboxId: "outbox_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      userId: "user_123"
    })).resolves.toBe(true);

    expect(inngestSendMock).toHaveBeenCalledWith({
      name: DOCUMENT_PROCESSING_OUTBOX_DISPATCH_REQUESTED_EVENT_NAME,
      data: {
        outboxId: "outbox_123",
        documentId: "doc_123",
        processingRunId: "run_123",
        userId: "user_123"
      }
    });
  });

  it("logs and suppresses wake event send failures", async () => {
    const sendError = new Error("provider unavailable");
    inngestSendMock.mockRejectedValue(sendError);

    await expect(requestDocumentProcessingQueueOutboxDispatch({
      outboxId: "outbox_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      userId: "user_123"
    })).resolves.toBe(false);

    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Document processing queue outbox wake request failed.",
      sendError,
      {
        outboxId: "outbox_123",
        documentId: "doc_123",
        processingRunId: "run_123"
      }
    );
  });
});

describe("processDocumentProcessingQueueOutboxEntry", () => {
  it("claims, sends, and marks the outbox entry complete", async () => {
    const outboxClient = mockOutboxClient({
      findUnique: jest.fn().mockResolvedValue(buildOutbox()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });

    await expect(processDocumentProcessingQueueOutboxEntry("outbox_123")).resolves.toEqual({
      outboxId: "outbox_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      dispatched: true,
      attempts: 1,
      status: "COMPLETED"
    });

    expect(outboxClient.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: "outbox_123",
        attempts: { lt: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS }
      }),
      data: {
        status: "PROCESSING",
        lockedAt: expect.any(Date),
        lastError: null
      }
    });
    expect(inngestSendMock).toHaveBeenCalledWith({
      name: DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME,
      data: {
        documentId: "doc_123",
        userId: "user_123",
        processingRunId: "run_123"
      }
    });
    expect(outboxClient.update).toHaveBeenCalledWith({
      where: { id: "outbox_123" },
      data: {
        status: "COMPLETED",
        attempts: 1,
        lockedAt: null,
        nextAttemptAt: null,
        completedAt: expect.any(Date),
        lastError: null
      }
    });
  });

  it("records retryable dispatch failures without exposing provider internals", async () => {
    const outboxClient = mockOutboxClient({
      findUnique: jest.fn().mockResolvedValue(buildOutbox()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });
    inngestSendMock.mockRejectedValue(new Error("provider leaked request details"));

    await expect(processDocumentProcessingQueueOutboxEntry("outbox_123")).resolves.toEqual({
      outboxId: "outbox_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      dispatched: false,
      attempts: 1,
      status: "PENDING",
      errorMessage: "Document processing dispatch failed."
    });

    expect(outboxClient.update).toHaveBeenCalledWith({
      where: { id: "outbox_123" },
      data: {
        status: "PENDING",
        attempts: 1,
        lockedAt: null,
        nextAttemptAt: expect.any(Date),
        lastError: "Document processing dispatch failed."
      }
    });
    expect(failDocumentProcessingStageMock).not.toHaveBeenCalled();
    expect(markDocumentFailedMock).not.toHaveBeenCalled();
  });

  it("marks the queued stage and document failed after the final dispatch attempt", async () => {
    const outboxClient = mockOutboxClient({
      findUnique: jest.fn().mockResolvedValue(buildOutbox({
        attempts: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS - 1
      })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });
    inngestSendMock.mockRejectedValue(new Error("provider unavailable"));

    await expect(processDocumentProcessingQueueOutboxEntry("outbox_123")).resolves.toMatchObject({
      outboxId: "outbox_123",
      dispatched: false,
      attempts: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS,
      status: "FAILED",
      errorMessage: "Document processing dispatch failed."
    });

    expect(outboxClient.update).toHaveBeenCalledWith({
      where: { id: "outbox_123" },
      data: {
        status: "FAILED",
        attempts: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS,
        lockedAt: null,
        nextAttemptAt: null,
        lastError: "Document processing dispatch failed."
      }
    });
    expect(failDocumentProcessingStageMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      processingRunId: "run_123",
      stage: "QUEUED",
      failureReason: DOCUMENT_QUEUE_FAILURE_REASON
    });
    expect(markDocumentFailedMock).toHaveBeenCalledWith("doc_123", DOCUMENT_QUEUE_FAILURE_REASON);
  });

  it("does not send or mutate processing state when a duplicate dispatcher cannot claim the row", async () => {
    const outboxClient = mockOutboxClient({
      findUnique: jest.fn().mockResolvedValue(buildOutbox()),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn()
    });

    await expect(processDocumentProcessingQueueOutboxEntry("outbox_123")).resolves.toBeNull();

    expect(inngestSendMock).not.toHaveBeenCalled();
    expect(outboxClient.update).not.toHaveBeenCalled();
    expect(failDocumentProcessingStageMock).not.toHaveBeenCalled();
    expect(markDocumentFailedMock).not.toHaveBeenCalled();
  });
});

describe("processPendingDocumentProcessingQueueOutbox", () => {
  it("processes due outbox rows in a bounded batch", async () => {
    const outboxClient = mockOutboxClient({
      findMany: jest.fn().mockResolvedValue([{ id: "outbox_123" }]),
      findUnique: jest.fn().mockResolvedValue(buildOutbox()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });

    await expect(processPendingDocumentProcessingQueueOutbox(500)).resolves.toEqual({
      scanned: 1,
      processed: 1,
      completed: 1,
      failed: 0,
      deferred: 0
    });

    expect(outboxClient.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        attempts: { lt: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS }
      }),
      select: {
        id: true
      },
      orderBy: {
        createdAt: "asc"
      },
      take: DOCUMENT_PROCESSING_QUEUE_OUTBOX_DEFAULT_BATCH_SIZE
    });
  });
});
