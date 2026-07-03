import type { Prisma } from "@prisma/client";

export const DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS = 5;

const DOCUMENT_PROCESSING_QUEUE_OUTBOX_LOCK_TIMEOUT_MS = 5 * 60 * 1000;

function getStaleOutboxLockCutoff(now = new Date()): Date {
  return new Date(now.getTime() - DOCUMENT_PROCESSING_QUEUE_OUTBOX_LOCK_TIMEOUT_MS);
}

export function buildClaimableDocumentProcessingQueueOutboxWhere(now = new Date()): Prisma.DocumentProcessingQueueOutboxWhereInput {
  return {
    attempts: { lt: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS },
    OR: [
      {
        status: "PENDING",
        OR: [
          { nextAttemptAt: null },
          { nextAttemptAt: { lte: now } }
        ]
      },
      { status: "PROCESSING", lockedAt: null },
      { status: "PROCESSING", lockedAt: { lt: getStaleOutboxLockCutoff(now) } }
    ]
  };
}
