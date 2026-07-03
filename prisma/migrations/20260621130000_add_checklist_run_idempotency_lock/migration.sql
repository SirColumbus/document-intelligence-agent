-- Add active-run idempotency and worker claim fields for checklist execution.

ALTER TABLE "ChecklistRun"
  ADD COLUMN "activeRunKey" TEXT,
  ADD COLUMN "lockedAt" TIMESTAMP(3),
  ADD COLUMN "lockExpiresAt" TIMESTAMP(3),
  ADD COLUMN "lockToken" TEXT;

CREATE UNIQUE INDEX "ChecklistRun_activeRunKey_key" ON "ChecklistRun"("activeRunKey");
CREATE INDEX "ChecklistRun_status_lockExpiresAt_idx" ON "ChecklistRun"("status", "lockExpiresAt");
