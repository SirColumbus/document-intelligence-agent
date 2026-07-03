import type { StorageCleanupStatus, StorageCleanupTask } from "@prisma/client";
import { AppError } from "@/lib/api-error";
import { isTransientDatabaseError } from "@/lib/server/database-errors";
import { logServerInfo } from "@/lib/server/logger";
import { getPrisma } from "@/lib/server/prisma";
import { deletePrivateFile } from "@/lib/services/storage-service";

export const STORAGE_CLEANUP_MAX_ATTEMPTS = 5;
export const STORAGE_CLEANUP_DEFAULT_BATCH_SIZE = 20;

const STORAGE_CLEANUP_LOCK_TIMEOUT_MS = 15 * 60 * 1000;
const STORAGE_CLEANUP_ERROR_MAX_LENGTH = 500;

type StorageCleanupTaskSummary = Pick<StorageCleanupTask, "id" | "storagePath" | "attempts">;

export type StorageCleanupTaskOutcome = {
  taskId: string;
  storagePath: string;
  completed: boolean;
  attempts: number;
  status: StorageCleanupStatus;
  errorMessage?: string;
};

export type StorageCleanupBatchOutcome = {
  scanned: number;
  processed: number;
  completed: number;
  failed: number;
  deferred: number;
};

function getStaleCleanupLockCutoff(now = new Date()): Date {
  return new Date(now.getTime() - STORAGE_CLEANUP_LOCK_TIMEOUT_MS);
}

function normalizeStorageCleanupBatchSize(batchSize: number | undefined): number {
  if (typeof batchSize !== "number" || !Number.isFinite(batchSize)) {
    return STORAGE_CLEANUP_DEFAULT_BATCH_SIZE;
  }

  return Math.min(Math.max(Math.trunc(batchSize), 1), STORAGE_CLEANUP_DEFAULT_BATCH_SIZE);
}

function toStoredCleanupError(error: unknown): string {
  const message = error instanceof AppError ? error.message : "Storage cleanup failed.";
  return message.slice(0, STORAGE_CLEANUP_ERROR_MAX_LENGTH);
}

function getSafeDatabaseErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : null;
}

async function claimStorageCleanupTask(taskId: string): Promise<StorageCleanupTaskSummary | null> {
  const prisma = getPrisma();
  const task = await prisma.storageCleanupTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      storagePath: true,
      attempts: true
    }
  });

  if (!task || task.attempts >= STORAGE_CLEANUP_MAX_ATTEMPTS) {
    return null;
  }

  const claim = await prisma.storageCleanupTask.updateMany({
    where: {
      id: task.id,
      attempts: { lt: STORAGE_CLEANUP_MAX_ATTEMPTS },
      OR: [
        { status: "PENDING" },
        { status: "PROCESSING", lockedAt: null },
        { status: "PROCESSING", lockedAt: { lt: getStaleCleanupLockCutoff() } }
      ]
    },
    data: {
      status: "PROCESSING",
      lockedAt: new Date(),
      lastError: null
    }
  });

  if (claim.count !== 1) {
    return null;
  }

  return task;
}

export async function processStorageCleanupTask(taskId: string): Promise<StorageCleanupTaskOutcome | null> {
  const task = await claimStorageCleanupTask(taskId);
  if (!task) {
    return null;
  }

  const prisma = getPrisma();

  try {
    await deletePrivateFile(task.storagePath);
  } catch (error) {
    const attempts = task.attempts + 1;
    const status: StorageCleanupStatus = attempts >= STORAGE_CLEANUP_MAX_ATTEMPTS ? "FAILED" : "PENDING";
    const errorMessage = toStoredCleanupError(error);

    await prisma.storageCleanupTask.update({
      where: { id: task.id },
      data: {
        status,
        attempts,
        lockedAt: null,
        lastError: errorMessage
      }
    });

    return {
      taskId: task.id,
      storagePath: task.storagePath,
      completed: false,
      attempts,
      status,
      errorMessage
    };
  }

  const attempts = task.attempts + 1;
  await prisma.storageCleanupTask.update({
    where: { id: task.id },
    data: {
      status: "COMPLETED",
      attempts,
      lockedAt: null,
      completedAt: new Date(),
      lastError: null
    }
  });

  return {
    taskId: task.id,
    storagePath: task.storagePath,
    completed: true,
    attempts,
    status: "COMPLETED"
  };
}

export async function processPendingStorageCleanupTasks(batchSize?: number): Promise<StorageCleanupBatchOutcome> {
  const prisma = getPrisma();
  let taskIds: Array<{ id: string }>;
  try {
    taskIds = await prisma.storageCleanupTask.findMany({
      where: {
        attempts: { lt: STORAGE_CLEANUP_MAX_ATTEMPTS },
        OR: [
          { status: "PENDING" },
          { status: "PROCESSING", lockedAt: null },
          { status: "PROCESSING", lockedAt: { lt: getStaleCleanupLockCutoff() } }
        ]
      },
      select: {
        id: true
      },
      orderBy: {
        createdAt: "asc"
      },
      take: normalizeStorageCleanupBatchSize(batchSize)
    });
  } catch (error) {
    if (!isTransientDatabaseError(error)) {
      throw error;
    }

    logServerInfo("Storage cleanup deferred because the database is busy.", {
      phase: "scan",
      failureCode: getSafeDatabaseErrorCode(error)
    });

    return {
      scanned: 0,
      processed: 0,
      completed: 0,
      failed: 0,
      deferred: 0
    };
  }

  const outcomes: Array<StorageCleanupTaskOutcome | null> = [];
  let deferredCount = 0;
  for (const [index, task] of taskIds.entries()) {
    try {
      outcomes.push(await processStorageCleanupTask(task.id));
    } catch (error) {
      if (!isTransientDatabaseError(error)) {
        throw error;
      }

      deferredCount += taskIds.length - index;
      logServerInfo("Storage cleanup backed off because the database is busy.", {
        taskId: task.id,
        phase: "process",
        deferredCount,
        failureCode: getSafeDatabaseErrorCode(error)
      });
      break;
    }
  }
  const processedOutcomes = outcomes.filter((outcome): outcome is StorageCleanupTaskOutcome => outcome !== null);

  return {
    scanned: taskIds.length,
    processed: processedOutcomes.length,
    completed: processedOutcomes.filter((outcome) => outcome.completed).length,
    failed: processedOutcomes.filter((outcome) => outcome.status === "FAILED").length,
    deferred: deferredCount + processedOutcomes.filter((outcome) => !outcome.completed && outcome.status !== "FAILED").length
  };
}
