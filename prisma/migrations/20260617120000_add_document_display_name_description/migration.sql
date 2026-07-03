ALTER TABLE "Document" ADD COLUMN "displayName" TEXT;
ALTER TABLE "Document" ADD COLUMN "description" TEXT;

UPDATE "Document" SET "displayName" = "fileName";

ALTER TABLE "Document" ALTER COLUMN "displayName" SET NOT NULL;
