import {
  inngest,
  type DocumentProcessingOutboxDispatchRequestedEvent,
  type ProcessDocumentEvent
} from "@/inngest/client";
import type { DocumentProcessingQueueOutboxStatus } from "@prisma/client";
import { AppError } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import { logServerError } from "@/lib/server/logger";
import { failDocumentProcessingStage, markDocumentFailed } from "@/lib/services/document-service";
import {
  buildClaimableDocumentProcessingQueueOutboxWhere,
  DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS
} from "@/lib/services/processing/document-processing-queue-outbox-policy";

export const DOCUMENT_QUEUE_FAILURE_REASON = "Document processing could not be queued. Please try again.";
export const DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME: ProcessDocumentEvent["name"] = "document/process.requested";
export const DOCUMENT_PROCESSING_OUTBOX_DISPATCH_REQUESTED_EVENT_NAME: DocumentProcessingOutboxDispatchRequestedEvent["name"] =
  "document-processing-outbox/dispatch.requested";
export const DOCUMENT_PROCESSING_QUEUE_OUTBOX_DEFAULT_BATCH_SIZE = 25;
export { DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS };

const DOCUMENT_PROCESSING_DISPATCH_FAILED_MESSAGE = "Document processing dispatch failed.";
const DOCUMENT_PROCESSING_QUEUE_OUTBOX_RETRY_BASE_DELAY_MS = 5_000;
const DOCUMENT_PROCESSING_QUEUE_OUTBOX_RETRY_MAX_DELAY_MS = 60_000;

export type EnqueueDocumentProcessingInput = ProcessDocumentEvent["data"];

export type EnqueueDocumentProcessingResult = {
  documentId: string;
  queued: true;
};

type DocumentProcessingQueueOutboxEntry = {
  id: string;
  documentId: string;
  userId: string;
  processingRunId: string;
  eventName: string;
  attempts: number;
};

export type DocumentProcessingQueueOutboxDispatchResult = {
  outboxId: string;
  documentId: string;
  processingRunId: string;
  dispatched: boolean;
  attempts: number;
  status: DocumentProcessingQueueOutboxStatus;
  errorMessage?: string;
};

export type DocumentProcessingQueueOutboxBatchResult = {
  scanned: number;
  processed: number;
  completed: number;
  failed: number;
  deferred: number;
};

function getRetryDelayMs(attempts: number): number {
  return Math.min(
    DOCUMENT_PROCESSING_QUEUE_OUTBOX_RETRY_BASE_DELAY_MS * (2 ** Math.max(attempts - 1, 0)),
    DOCUMENT_PROCESSING_QUEUE_OUTBOX_RETRY_MAX_DELAY_MS
  );
}

export async function enqueueDocumentProcessing(
  input: EnqueueDocumentProcessingInput
): Promise<EnqueueDocumentProcessingResult> {
  await inngest.send({
    name: DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME,
    data: {
      documentId: input.documentId,
      userId: input.userId,
      processingRunId: input.processingRunId
    }
  } satisfies ProcessDocumentEvent);

  return {
    documentId: input.documentId,
    queued: true
  };
}

export async function requestDocumentProcessingQueueOutboxDispatch(input: {
  outboxId: string;
  documentId: string;
  processingRunId: string;
  userId: string;
}): Promise<boolean> {
  try {
    await inngest.send({
      name: DOCUMENT_PROCESSING_OUTBOX_DISPATCH_REQUESTED_EVENT_NAME,
      data: input
    } satisfies DocumentProcessingOutboxDispatchRequestedEvent);
    return true;
  } catch (error) {
    logServerError("Document processing queue outbox wake request failed.", error, {
      outboxId: input.outboxId,
      documentId: input.documentId,
      processingRunId: input.processingRunId
    });
    return false;
  }
}

async function sendOutboxEntry(entry: DocumentProcessingQueueOutboxEntry): Promise<void> {
  if (entry.eventName !== DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME) {
    throw new AppError("Document processing dispatch event is invalid.", "PROCESSING_FAILED", 500);
  }

  await inngest.send({
    name: DOCUMENT_PROCESSING_REQUESTED_EVENT_NAME,
    data: {
      documentId: entry.documentId,
      userId: entry.userId,
      processingRunId: entry.processingRunId
    }
  } satisfies ProcessDocumentEvent);
}

export async function processDocumentProcessingQueueOutboxEntry(
  outboxId: string
): Promise<DocumentProcessingQueueOutboxDispatchResult | null> {
  const prisma = getPrisma();
  const entry = await prisma.documentProcessingQueueOutbox.findUnique({
    where: { id: outboxId },
    select: {
      id: true,
      documentId: true,
      userId: true,
      processingRunId: true,
      eventName: true,
      attempts: true
    }
  });

  if (!entry) {
    return null;
  }

  const now = new Date();
  const claim = await prisma.documentProcessingQueueOutbox.updateMany({
    where: {
      id: outboxId,
      ...buildClaimableDocumentProcessingQueueOutboxWhere(now)
    },
    data: {
      status: "PROCESSING",
      lockedAt: now,
      lastError: null
    }
  });

  if (claim.count !== 1) {
    return null;
  }

  const attempts = entry.attempts + 1;

  try {
    await sendOutboxEntry(entry);
    await prisma.documentProcessingQueueOutbox.update({
      where: { id: outboxId },
      data: {
        status: "COMPLETED",
        attempts,
        lockedAt: null,
        nextAttemptAt: null,
        completedAt: new Date(),
        lastError: null
      }
    });

    return {
      outboxId,
      documentId: entry.documentId,
      processingRunId: entry.processingRunId,
      dispatched: true,
      attempts,
      status: "COMPLETED"
    };
  } catch (error) {
    const isFinalAttempt = attempts >= DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS;
    const status: DocumentProcessingQueueOutboxStatus = isFinalAttempt ? "FAILED" : "PENDING";

    logServerError("Document processing queue outbox dispatch failed.", error, {
      outboxId,
      documentId: entry.documentId,
      processingRunId: entry.processingRunId,
      attempts,
      finalAttempt: isFinalAttempt
    });

    await prisma.documentProcessingQueueOutbox.update({
      where: { id: outboxId },
      data: {
        status,
        attempts,
        lockedAt: null,
        nextAttemptAt: isFinalAttempt ? null : new Date(Date.now() + getRetryDelayMs(attempts)),
        lastError: DOCUMENT_PROCESSING_DISPATCH_FAILED_MESSAGE
      }
    });

    if (isFinalAttempt) {
      await failDocumentProcessingStage({
        documentId: entry.documentId,
        processingRunId: entry.processingRunId,
        stage: "QUEUED",
        failureReason: DOCUMENT_QUEUE_FAILURE_REASON
      });
      await markDocumentFailed(entry.documentId, DOCUMENT_QUEUE_FAILURE_REASON);
    }

    return {
      outboxId,
      documentId: entry.documentId,
      processingRunId: entry.processingRunId,
      dispatched: false,
      attempts,
      status,
      errorMessage: DOCUMENT_PROCESSING_DISPATCH_FAILED_MESSAGE
    };
  }
}

export async function processPendingDocumentProcessingQueueOutbox(
  maxRuntimeMs = Number.POSITIVE_INFINITY
): Promise<DocumentProcessingQueueOutboxBatchResult> {
  const prisma = getPrisma();
  const startedAtMs = Date.now();
  const entries = await prisma.documentProcessingQueueOutbox.findMany({
    where: buildClaimableDocumentProcessingQueueOutboxWhere(),
    select: {
      id: true
    },
    orderBy: {
      createdAt: "asc"
    },
    take: DOCUMENT_PROCESSING_QUEUE_OUTBOX_DEFAULT_BATCH_SIZE
  });

  const summary: DocumentProcessingQueueOutboxBatchResult = {
    scanned: entries.length,
    processed: 0,
    completed: 0,
    failed: 0,
    deferred: 0
  };

  for (const [index, entry] of entries.entries()) {
    if (Date.now() - startedAtMs >= maxRuntimeMs) {
      summary.deferred += entries.length - index;
      break;
    }

    const result = await processDocumentProcessingQueueOutboxEntry(entry.id);
    if (!result) {
      summary.deferred += 1;
      continue;
    }

    summary.processed += 1;
    if (result.status === "COMPLETED") {
      summary.completed += 1;
    } else if (result.status === "FAILED") {
      summary.failed += 1;
    } else {
      summary.deferred += 1;
    }
  }

  return summary;
}
