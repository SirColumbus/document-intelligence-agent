-- Manual cleanup after the 1536-to-1024 repair rollback/audit window closes.
-- Run only after all chunks have been re-embedded into DocumentChunk.embedding
-- as vector(1024), the readiness check passes, and rollback to the legacy
-- 1536-dimensional vectors is no longer required.
ALTER TABLE "DocumentChunk" DROP COLUMN IF EXISTS "embedding1536";
