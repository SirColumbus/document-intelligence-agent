# Controlled Surface Review: RAG, OCR, Auth, And Storage

Date: 2026-06-18

Approval status: approved by owner on 2026-06-18.

This record exists because local rules require explicit owner approval before implementation/execution and documentation for new dependencies, providers, env vars, auth behavior, or storage behavior. The rule is not a reason to skip important production-grade work: when controlled work is required, ask for owner approval with the reason and impact, then execute after approval.

Owner approval covers the controlled surfaces listed below, including the two-provider AI setup: Claude/Anthropic for extraction, reasoning, report writing, and Q&A generation; Voyage AI only for embedding generation.

## Controlled Changes

| Surface | Files | Change | Production risk | Required approval decision |
| --- | --- | --- | --- | --- |
| Environment and provider config | `.env.example`, `src/lib/env.ts`, `src/lib/services/rag-service.ts` | Adds `VOYAGE_API_KEY`, `VOYAGE_EMBEDDING_MODEL`, and `VOYAGE_EMBEDDING_DIMENSIONS`; uses Voyage AI embeddings for document chunks and RAG queries. | New secret, new external provider dependency, request cost, availability, model/dimension lock to database schema. | Approved Voyage AI as the embedding provider and `voyage-4-lite` at 1024 dimensions on 2026-06-18. |
| Database vector storage | `prisma/schema.prisma`, `prisma/migrations/*rag*`, `prisma/manual_migrations/*vector*`, `docs/production-rag-vector-runbook.md` | Adds pgvector storage, staged backfill, manual indexes, cutover, drift scripts, and scoped vector search. | Production migration requires ordered manual steps, backup readiness, write coordination, and vector dimension immutability. | Approved staged production runbook and manual migration operator checklist on 2026-06-18. |
| OCR provider activation | `src/lib/services/ocr-service.ts`, `src/lib/env.ts` | Activates Mammoth, pdf-parse, optional Textract, and Tesseract provider paths using existing package surface and existing AWS env keys. | Provider fallback can change extraction output, latency, AWS usage, local CPU cost, and failure modes. | Approved OCR provider order and fallback behavior on 2026-06-18. |
| Auth forwarding | `src/proxy.ts`, `src/lib/auth/supabase-server.ts`, `src/lib/auth/trusted-auth-headers.ts`, `tests/unit/proxy.test.ts`, `tests/unit/supabase-server.test.ts` | Forwards validated Supabase identity from proxy to server code using signed, short-lived trusted headers; strips spoofed inbound trusted headers. | New trust boundary; matcher drift or signing mistakes can create auth bypass risk. | Approved trusted-header forwarding on 2026-06-18. |
| Storage behavior | `src/lib/services/storage-service.ts`, `src/app/api/documents/upload/route.ts`, `tests/unit/storage-service.test.ts`, `tests/unit/upload-route.test.ts` | Requires the configured Supabase bucket to be private before upload/download and downloads private bytes for OCR. | Storage metadata checks add provider calls and can block processing if bucket visibility cannot be verified. | Approved private-bucket enforcement and download behavior on 2026-06-18. |
| Document delete storage cleanup | `prisma/schema.prisma`, `prisma/migrations/20260618133000_add_storage_cleanup_tasks/migration.sql`, `src/lib/services/document-service.ts`, `src/lib/services/storage-cleanup-service.ts`, `src/app/api/documents/[id]/route.ts`, `src/inngest/functions/storage-cleanup.ts`, `scripts/list-failed-storage-cleanups.ts`, `docs/storage-cleanup-operator-runbook.md` | Adds a durable `StorageCleanupTask` row in the same transaction as owned document deletion, then attempts private blob deletion, retries pending/stale cleanup tasks on a scheduled Inngest function, and provides a read-only operator command plus runbook for failed cleanup inspection. | Document deletion now persists storage cleanup intent, adds a retry table and scheduled worker, and may leave retry metadata for operator review when cleanup repeatedly fails. The operator command exposes storage paths only to authorized shell/database operators. | Approved by owner on 2026-06-18 after review of the orphaned blob risk, storage behavior impact, and failed-cleanup operator inspection requirement. |
| Package scripts | `package.json` | Adds post-cutover and post-cleanup Prisma drift scripts. | Operational scripts depend on `DATABASE_URL` and should be run only by approved operators. | Approved scripts as deploy-time checks, not automatic app runtime behavior, on 2026-06-18. |
| Dependency version changes | `package.json`, `package-lock.json` | Updates existing dependency entries for `@anthropic-ai/sdk`, `jest`, `jest-environment-jsdom`, and `ts-jest` without adding a new package name. | SDK/runtime behavior, transitive dependency graph, test runner behavior, Node engine compatibility, and lockfile reproducibility can change even when package names already exist. | Approved these dependency version changes as part of the same controlled-surface review on 2026-06-18. |

## Review Requirements

- Do not mark future controlled-surface work production-ready while approval status is pending.
- Ask for and receive explicit owner approval before executing future controlled-surface work.
- Do not avoid required production-grade work only because it is controlled; request approval first, then implement once approved.
- Keep provider secrets in environment configuration only; do not commit real values.
- Keep `process.env` reads centralized in `src/lib/env.ts`.
- Keep Voyage embedding dimensions equal to `DATABASE_EMBEDDING_VECTOR_DIMENSIONS` and pgvector schema dimensions.
- Verify auth missing-token, invalid-token, failed-refresh, spoofed-header, stale-signature, and fresh-signature branches before accepting auth forwarding.
- Verify storage never returns public or signed URLs for private document files.
- Run `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` before requesting final approval.

## Rollback Or Rejection Path

If approval is denied, remove the unapproved surface instead of shipping it partially:

- Remove Voyage env vars, embedding calls, and vector writes if Voyage AI or pgvector is not approved.
- Remove trusted auth header forwarding and rely on direct Supabase token verification if auth forwarding is not approved.
- Revert OCR provider activation to the previously approved placeholder or approved provider subset if OCR provider behavior is not approved.
- Revert storage download/private-bucket enforcement changes only if an alternative private storage contract is approved.
