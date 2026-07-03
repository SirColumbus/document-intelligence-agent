-- Add persisted checklist execution, findings, citations, and reviewer state.

CREATE TYPE "ChecklistRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

CREATE TYPE "ChecklistFindingStatus" AS ENUM ('FOUND', 'AT_RISK', 'NEEDS_REVIEW', 'NOT_FOUND');

CREATE TYPE "ChecklistRiskLevel" AS ENUM ('NONE', 'LOW', 'MEDIUM', 'HIGH', 'UNKNOWN');

CREATE TYPE "ChecklistReviewerStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'NEEDS_REVIEW');

ALTER TYPE "AuditAction" ADD VALUE 'CHECKLIST_RUN_STARTED';
ALTER TYPE "AuditAction" ADD VALUE 'CHECKLIST_RUN_COMPLETED';
ALTER TYPE "AuditAction" ADD VALUE 'CHECKLIST_RUN_FAILED';
ALTER TYPE "AuditAction" ADD VALUE 'CHECKLIST_FINDING_APPROVED';
ALTER TYPE "AuditAction" ADD VALUE 'CHECKLIST_FINDING_REJECTED';
ALTER TYPE "AuditAction" ADD VALUE 'CHECKLIST_FINDING_NEEDS_REVIEW';

CREATE TABLE "ChecklistTemplate" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "documentType" "DocumentType" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistTemplate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChecklistQuestion" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "riskGuidance" TEXT,
    "position" INTEGER NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistQuestion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChecklistRun" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "status" "ChecklistRunStatus" NOT NULL DEFAULT 'RUNNING',
    "plannerJson" JSONB NOT NULL,
    "failureReason" TEXT,
    "totalQuestions" INTEGER NOT NULL DEFAULT 0,
    "completedQuestions" INTEGER NOT NULL DEFAULT 0,
    "verifiedFindingCount" INTEGER NOT NULL DEFAULT 0,
    "missingEvidenceCount" INTEGER NOT NULL DEFAULT 0,
    "citationSupportRate" DOUBLE PRECISION,
    "averageConfidence" DOUBLE PRECISION,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChecklistFinding" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "status" "ChecklistFindingStatus" NOT NULL,
    "riskLevel" "ChecklistRiskLevel" NOT NULL DEFAULT 'UNKNOWN',
    "answer" TEXT NOT NULL,
    "rationale" TEXT,
    "confidence" DOUBLE PRECISION,
    "modelJson" JSONB NOT NULL,
    "citationQuoteVerified" BOOLEAN NOT NULL DEFAULT false,
    "evidenceMissing" BOOLEAN NOT NULL DEFAULT false,
    "qualityIssues" JSONB NOT NULL,
    "reviewerStatus" "ChecklistReviewerStatus" NOT NULL DEFAULT 'PENDING',
    "reviewerNote" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistFinding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChecklistFindingCitation" (
    "id" TEXT NOT NULL,
    "findingId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "citationIndex" INTEGER NOT NULL,
    "quotedText" TEXT NOT NULL,
    "pageNumber" INTEGER,
    "section" TEXT,
    "chunkPosition" INTEGER NOT NULL,
    "chunkContentHash" TEXT NOT NULL,
    "relevanceScore" DOUBLE PRECISION,
    "verified" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChecklistFindingCitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChecklistTemplate_key_version_key" ON "ChecklistTemplate"("key", "version");
CREATE INDEX "ChecklistTemplate_documentType_isActive_idx" ON "ChecklistTemplate"("documentType", "isActive");

CREATE UNIQUE INDEX "ChecklistQuestion_templateId_key_key" ON "ChecklistQuestion"("templateId", "key");
CREATE INDEX "ChecklistQuestion_templateId_position_idx" ON "ChecklistQuestion"("templateId", "position");

CREATE INDEX "ChecklistRun_documentId_createdAt_idx" ON "ChecklistRun"("documentId", "createdAt");
CREATE INDEX "ChecklistRun_userId_createdAt_idx" ON "ChecklistRun"("userId", "createdAt");
CREATE INDEX "ChecklistRun_status_createdAt_idx" ON "ChecklistRun"("status", "createdAt");

CREATE UNIQUE INDEX "ChecklistFinding_runId_questionId_key" ON "ChecklistFinding"("runId", "questionId");
CREATE INDEX "ChecklistFinding_documentId_status_idx" ON "ChecklistFinding"("documentId", "status");
CREATE INDEX "ChecklistFinding_reviewerStatus_updatedAt_idx" ON "ChecklistFinding"("reviewerStatus", "updatedAt");

CREATE UNIQUE INDEX "ChecklistFindingCitation_findingId_citationIndex_key" ON "ChecklistFindingCitation"("findingId", "citationIndex");
CREATE INDEX "ChecklistFindingCitation_documentId_idx" ON "ChecklistFindingCitation"("documentId");
CREATE INDEX "ChecklistFindingCitation_chunkId_idx" ON "ChecklistFindingCitation"("chunkId");

ALTER TABLE "ChecklistQuestion" ADD CONSTRAINT "ChecklistQuestion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ChecklistTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChecklistRun" ADD CONSTRAINT "ChecklistRun_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChecklistRun" ADD CONSTRAINT "ChecklistRun_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ChecklistTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ChecklistFinding" ADD CONSTRAINT "ChecklistFinding_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ChecklistRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChecklistFinding" ADD CONSTRAINT "ChecklistFinding_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChecklistFinding" ADD CONSTRAINT "ChecklistFinding_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "ChecklistQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ChecklistFindingCitation" ADD CONSTRAINT "ChecklistFindingCitation_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "ChecklistFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChecklistFindingCitation" ADD CONSTRAINT "ChecklistFindingCitation_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChecklistFindingCitation" ADD CONSTRAINT "ChecklistFindingCitation_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "DocumentChunk"("id") ON DELETE CASCADE ON UPDATE CASCADE;
