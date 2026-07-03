import { readFileSync } from "fs";
import { join } from "path";

const changeControlRecord = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-06-18-controlled-surface-review.md"),
  "utf8"
);
const embeddingBakeoffChangeControlRecord = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-06-23-embedding-provider-bakeoff.md"),
  "utf8"
);
const uploadIdempotencyChangeControlRecord = readFileSync(
  join(process.cwd(), "docs", "change-control", "2026-07-01-upload-idempotency-safe-retry.md"),
  "utf8"
);

const agentsInstructions = readFileSync(join(process.cwd(), "AGENTS.md"), "utf8");

describe("controlled surface change record", () => {
  it("keeps local governance explicit for controlled production surfaces", () => {
    expect(agentsInstructions).toContain(
      "deps/providers/env/auth/storage/public URLs/`any`/sensitive logs/direct `process.env`"
    );
    expect(agentsInstructions).toContain("owner OK+change-control before execution");
    expect(agentsInstructions).toContain("no direct `main` pushes");
    expect(agentsInstructions).toContain("push feature branches; open PRs to `main`");
    expect(agentsInstructions).toContain("merge only after CI/review are clean or explicitly accepted");
  });

  it("documents the env/provider/auth/storage surfaces introduced by the branch", () => {
    expect(changeControlRecord).toContain("Approval status:");
    expect(changeControlRecord).toContain("VOYAGE_API_KEY");
    expect(changeControlRecord).toContain("VOYAGE_EMBEDDING_MODEL");
    expect(changeControlRecord).toContain("VOYAGE_EMBEDDING_DIMENSIONS");
    expect(changeControlRecord).toContain("Auth forwarding");
    expect(changeControlRecord).toContain("Storage behavior");
    expect(changeControlRecord).toContain("Document delete storage cleanup");
    expect(changeControlRecord).toContain("StorageCleanupTask");
    expect(changeControlRecord).toContain("scripts/list-failed-storage-cleanups.ts");
    expect(changeControlRecord).toContain("docs/storage-cleanup-operator-runbook.md");
    expect(changeControlRecord).toContain("Approved by owner on 2026-06-18 after review of the orphaned blob risk");
    expect(changeControlRecord).toContain("OCR provider activation");
    expect(changeControlRecord).toContain("Database vector storage");
    expect(changeControlRecord).toContain("Dependency version changes");
    expect(changeControlRecord).toContain("@anthropic-ai/sdk");
    expect(changeControlRecord).toContain("jest-environment-jsdom");
    expect(changeControlRecord).toContain("ts-jest");
    expect(changeControlRecord).toContain("explicit owner approval before executing future controlled-surface work");
    expect(changeControlRecord).toContain("Do not avoid required production-grade work only because it is controlled");
  });

  it("documents the Jina provider B and embedding bake-off controlled surface", () => {
    expect(embeddingBakeoffChangeControlRecord).toContain("Approval status:");
    expect(embeddingBakeoffChangeControlRecord).toContain("EMBEDDING_PROVIDER");
    expect(embeddingBakeoffChangeControlRecord).toContain("JINA_API_KEY");
    expect(embeddingBakeoffChangeControlRecord).toContain("JINA_EMBEDDING_ENDPOINT");
    expect(embeddingBakeoffChangeControlRecord).toContain("JINA_EMBEDDING_MODEL");
    expect(embeddingBakeoffChangeControlRecord).toContain("JINA_EMBEDDING_DIMENSIONS");
    expect(embeddingBakeoffChangeControlRecord).toContain("Vector-space compatibility guard");
    expect(embeddingBakeoffChangeControlRecord).toContain("Changing the active provider requires re-indexing document chunks");
    expect(embeddingBakeoffChangeControlRecord).toContain("npm run embedding:bakeoff");
    expect(embeddingBakeoffChangeControlRecord).toContain("without printing secrets or raw vectors");
  });

  it("documents the upload idempotency and safe retry controlled surface", () => {
    expect(uploadIdempotencyChangeControlRecord).toContain("Upload Idempotency Safe Retry Change Control");
    expect(uploadIdempotencyChangeControlRecord).toContain(
      'Approval status: approved by owner request "ALRIGHT GO AHEAD. FIX IT SOLID"'
    );
    expect(uploadIdempotencyChangeControlRecord).toContain("Document.uploadRequestId");
    expect(uploadIdempotencyChangeControlRecord).toContain("Document.uploadCompletedAt");
    expect(uploadIdempotencyChangeControlRecord).toContain("Existing callers without an upload request id remain compatible");
  });
});
