-- Mark system-managed projects used to keep single-document workflows on the
-- project checklist model without exposing those containers in user project UI.

ALTER TABLE "Project"
ADD COLUMN "isImplicit" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Project_userId_isImplicit_archivedAt_createdAt_idx"
ON "Project"("userId", "isImplicit", "archivedAt", "createdAt");
