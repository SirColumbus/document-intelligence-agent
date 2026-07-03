import { AppError } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import { logServerInfo } from "@/lib/server/logger";
import { deletePrivateFile } from "@/lib/services/storage-service";
import {
  processPendingStorageCleanupTasks,
  processStorageCleanupTask,
  STORAGE_CLEANUP_DEFAULT_BATCH_SIZE,
  STORAGE_CLEANUP_MAX_ATTEMPTS
} from "@/lib/services/storage-cleanup-service";

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

jest.mock("@/lib/services/storage-service", () => ({
  deletePrivateFile: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerInfo: jest.fn()
}));

const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const deletePrivateFileMock = deletePrivateFile as jest.MockedFunction<typeof deletePrivateFile>;
const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;

function mockStorageCleanupTaskClient(overrides: {
  findUnique?: jest.Mock;
  updateMany?: jest.Mock;
  update?: jest.Mock;
  findMany?: jest.Mock;
}) {
  const storageCleanupTask = {
    findUnique: overrides.findUnique ?? jest.fn(),
    updateMany: overrides.updateMany ?? jest.fn(),
    update: overrides.update ?? jest.fn(),
    findMany: overrides.findMany ?? jest.fn()
  };

  getPrismaMock.mockReturnValue({
    storageCleanupTask
  } as unknown as ReturnType<typeof getPrisma>);

  return storageCleanupTask;
}

beforeEach(() => {
  getPrismaMock.mockReset();
  deletePrivateFileMock.mockReset();
  deletePrivateFileMock.mockResolvedValue(undefined);
  logServerInfoMock.mockReset();
});

describe("processStorageCleanupTask", () => {
  it("claims and completes a pending storage cleanup task", async () => {
    const storageCleanupTask = mockStorageCleanupTaskClient({
      findUnique: jest.fn().mockResolvedValue({
        id: "cleanup_123",
        storagePath: "user_123/doc_123/contract.pdf",
        attempts: 0
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });

    await expect(processStorageCleanupTask("cleanup_123")).resolves.toMatchObject({
      taskId: "cleanup_123",
      storagePath: "user_123/doc_123/contract.pdf",
      completed: true,
      attempts: 1,
      status: "COMPLETED"
    });

    expect(storageCleanupTask.updateMany).toHaveBeenCalledWith({
      where: {
        id: "cleanup_123",
        attempts: { lt: STORAGE_CLEANUP_MAX_ATTEMPTS },
        OR: [
          { status: "PENDING" },
          { status: "PROCESSING", lockedAt: null },
          { status: "PROCESSING", lockedAt: { lt: expect.any(Date) } }
        ]
      },
      data: {
        status: "PROCESSING",
        lockedAt: expect.any(Date),
        lastError: null
      }
    });
    expect(deletePrivateFileMock).toHaveBeenCalledWith("user_123/doc_123/contract.pdf");
    expect(storageCleanupTask.update).toHaveBeenCalledWith({
      where: { id: "cleanup_123" },
      data: {
        status: "COMPLETED",
        attempts: 1,
        lockedAt: null,
        completedAt: expect.any(Date),
        lastError: null
      }
    });
  });

  it("records retryable cleanup failures without exposing provider errors", async () => {
    const storageCleanupTask = mockStorageCleanupTaskClient({
      findUnique: jest.fn().mockResolvedValue({
        id: "cleanup_123",
        storagePath: "user_123/doc_123/contract.pdf",
        attempts: 0
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });
    deletePrivateFileMock.mockRejectedValue(new Error("provider leaked bucket internals"));

    await expect(processStorageCleanupTask("cleanup_123")).resolves.toEqual({
      taskId: "cleanup_123",
      storagePath: "user_123/doc_123/contract.pdf",
      completed: false,
      attempts: 1,
      status: "PENDING",
      errorMessage: "Storage cleanup failed."
    });

    expect(storageCleanupTask.update).toHaveBeenCalledWith({
      where: { id: "cleanup_123" },
      data: {
        status: "PENDING",
        attempts: 1,
        lockedAt: null,
        lastError: "Storage cleanup failed."
      }
    });
  });

  it("marks cleanup failed after the final retry attempt", async () => {
    const storageCleanupTask = mockStorageCleanupTaskClient({
      findUnique: jest.fn().mockResolvedValue({
        id: "cleanup_123",
        storagePath: "user_123/doc_123/contract.pdf",
        attempts: STORAGE_CLEANUP_MAX_ATTEMPTS - 1
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });
    deletePrivateFileMock.mockRejectedValue(new AppError("Could not delete stored file. Please try again.", "PROCESSING_FAILED", 500));

    await expect(processStorageCleanupTask("cleanup_123")).resolves.toMatchObject({
      completed: false,
      attempts: STORAGE_CLEANUP_MAX_ATTEMPTS,
      status: "FAILED",
      errorMessage: "Could not delete stored file. Please try again."
    });

    expect(storageCleanupTask.update).toHaveBeenCalledWith({
      where: { id: "cleanup_123" },
      data: {
        status: "FAILED",
        attempts: STORAGE_CLEANUP_MAX_ATTEMPTS,
        lockedAt: null,
        lastError: "Could not delete stored file. Please try again."
      }
    });
  });

  it("does not call storage when the task cannot be claimed", async () => {
    mockStorageCleanupTaskClient({
      findUnique: jest.fn().mockResolvedValue({
        id: "cleanup_123",
        storagePath: "user_123/doc_123/contract.pdf",
        attempts: 0
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 })
    });

    await expect(processStorageCleanupTask("cleanup_123")).resolves.toBeNull();

    expect(deletePrivateFileMock).not.toHaveBeenCalled();
  });
});

describe("processPendingStorageCleanupTasks", () => {
  it("processes only claimable pending or stale cleanup tasks in bounded batches", async () => {
    const storageCleanupTask = mockStorageCleanupTaskClient({
      findMany: jest.fn().mockResolvedValue([{ id: "cleanup_123" }]),
      findUnique: jest.fn().mockResolvedValue({
        id: "cleanup_123",
        storagePath: "user_123/doc_123/contract.pdf",
        attempts: 0
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({})
    });

    await expect(processPendingStorageCleanupTasks(500)).resolves.toEqual({
      scanned: 1,
      processed: 1,
      completed: 1,
      failed: 0,
      deferred: 0
    });

    expect(storageCleanupTask.findMany).toHaveBeenCalledWith({
      where: {
        attempts: { lt: STORAGE_CLEANUP_MAX_ATTEMPTS },
        OR: [
          { status: "PENDING" },
          { status: "PROCESSING", lockedAt: null },
          { status: "PROCESSING", lockedAt: { lt: expect.any(Date) } }
        ]
      },
      select: {
        id: true
      },
      orderBy: {
        createdAt: "asc"
      },
      take: STORAGE_CLEANUP_DEFAULT_BATCH_SIZE
    });
  });

  it("backs off cleanup scans when the database is busy", async () => {
    const busyDatabaseError = Object.assign(new Error("Timed out fetching a new connection"), {
      code: "P2024"
    });
    mockStorageCleanupTaskClient({
      findMany: jest.fn().mockRejectedValue(busyDatabaseError)
    });

    await expect(processPendingStorageCleanupTasks()).resolves.toEqual({
      scanned: 0,
      processed: 0,
      completed: 0,
      failed: 0,
      deferred: 0
    });
    expect(logServerInfoMock).toHaveBeenCalledWith("Storage cleanup deferred because the database is busy.", {
      phase: "scan",
      failureCode: "P2024"
    });
    expect(deletePrivateFileMock).not.toHaveBeenCalled();
  });

  it("backs off remaining cleanup tasks when processing hits database pressure", async () => {
    const busyDatabaseError = Object.assign(new Error("Timed out fetching a new connection"), {
      code: "P2024"
    });
    const storageCleanupTask = mockStorageCleanupTaskClient({
      findMany: jest.fn().mockResolvedValue([
        { id: "cleanup_busy" },
        { id: "cleanup_later" }
      ]),
      findUnique: jest.fn().mockRejectedValue(busyDatabaseError)
    });

    await expect(processPendingStorageCleanupTasks()).resolves.toEqual({
      scanned: 2,
      processed: 0,
      completed: 0,
      failed: 0,
      deferred: 2
    });
    expect(logServerInfoMock).toHaveBeenCalledWith("Storage cleanup backed off because the database is busy.", {
      taskId: "cleanup_busy",
      phase: "process",
      deferredCount: 2,
      failureCode: "P2024"
    });
    expect(storageCleanupTask.findUnique).toHaveBeenCalledTimes(1);
    expect(deletePrivateFileMock).not.toHaveBeenCalled();
  });
});
