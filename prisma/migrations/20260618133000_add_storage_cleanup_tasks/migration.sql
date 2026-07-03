-- CreateEnum
CREATE TYPE "StorageCleanupStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "StorageCleanupTask" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "status" "StorageCleanupStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorageCleanupTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StorageCleanupTask_status_createdAt_idx" ON "StorageCleanupTask"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StorageCleanupTask_userId_createdAt_idx" ON "StorageCleanupTask"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "StorageCleanupTask_documentId_idx" ON "StorageCleanupTask"("documentId");
