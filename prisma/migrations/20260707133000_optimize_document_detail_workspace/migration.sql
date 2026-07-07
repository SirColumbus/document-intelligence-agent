CREATE INDEX "ProjectDocument_documentId_createdAt_idx"
ON "ProjectDocument"("documentId", "createdAt");

CREATE INDEX "DocumentProcessingStage_documentId_updatedAt_createdAt_idx"
ON "DocumentProcessingStage"("documentId", "updatedAt", "createdAt");

CREATE INDEX "Artifact_documentId_createdAt_idx"
ON "Artifact"("documentId", "createdAt");

CREATE INDEX "ChecklistRun_documentId_userId_createdAt_idx"
ON "ChecklistRun"("documentId", "userId", "createdAt");

CREATE INDEX "ChecklistFinding_runId_documentId_id_idx"
ON "ChecklistFinding"("runId", "documentId", "id");

CREATE INDEX "ChecklistFindingCitation_findingId_documentId_citationIndex_idx"
ON "ChecklistFindingCitation"("findingId", "documentId", "citationIndex");

CREATE INDEX "ChecklistFindingCitation_documentId_verified_findingId_idx"
ON "ChecklistFindingCitation"("documentId", "verified", "findingId");
