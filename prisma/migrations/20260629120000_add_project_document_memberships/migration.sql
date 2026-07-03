-- CreateTable
CREATE TABLE "ProjectDocument" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "addedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectDocument_projectId_documentId_key" ON "ProjectDocument"("projectId", "documentId");

-- CreateIndex
CREATE INDEX "ProjectDocument_userId_projectId_idx" ON "ProjectDocument"("userId", "projectId");

-- CreateIndex
CREATE INDEX "ProjectDocument_userId_documentId_idx" ON "ProjectDocument"("userId", "documentId");

-- CreateIndex
CREATE INDEX "ProjectDocument_projectId_createdAt_idx" ON "ProjectDocument"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ProjectDocument_documentId_idx" ON "ProjectDocument"("documentId");

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- BackfillMemberships
INSERT INTO "ProjectDocument" ("id", "projectId", "documentId", "userId", "addedBy", "createdAt", "updatedAt")
SELECT
  'legacy_' || md5(document."projectId" || ':' || document."id"),
  document."projectId",
  document."id",
  document."userId",
  document."userId",
  document."createdAt",
  document."updatedAt"
FROM "Document" document
INNER JOIN "Project" project
  ON project."id" = document."projectId"
  AND project."userId" = document."userId"
WHERE document."projectId" IS NOT NULL
ON CONFLICT ("projectId", "documentId") DO NOTHING;
