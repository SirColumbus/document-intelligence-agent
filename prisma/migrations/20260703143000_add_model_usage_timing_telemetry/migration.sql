ALTER TABLE "WorkflowPhaseTiming"
  ADD COLUMN "cacheCreationInputTokens" INTEGER,
  ADD COLUMN "cacheReadInputTokens" INTEGER,
  ADD COLUMN "estimatedCostUsd" DOUBLE PRECISION;
