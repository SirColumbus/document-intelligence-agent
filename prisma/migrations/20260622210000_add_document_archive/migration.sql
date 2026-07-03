-- Add soft archive support for document-backed pipelines.

ALTER TABLE "Document"
ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Document_userId_archivedAt_createdAt_idx"
ON "Document"("userId", "archivedAt", "createdAt");
