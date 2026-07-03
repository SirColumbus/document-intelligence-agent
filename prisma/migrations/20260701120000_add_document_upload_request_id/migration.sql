ALTER TABLE "Document" ADD COLUMN "uploadRequestId" TEXT;
ALTER TABLE "Document" ADD COLUMN "uploadCompletedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Document_userId_uploadRequestId_key" ON "Document"("userId", "uploadRequestId");
