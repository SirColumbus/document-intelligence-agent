# Migration History Reconciliation

Date: 2026-07-01

Approval status: approved by owner request "nah i need you to fix this. make sure you review it very closely down to the root cause and fix it directly" on 2026-07-01.

## Reason

Document uploads were failing with `POST /api/documents/upload 500` before document creation because the running code expected `Document.uploadRequestId` and `Document.uploadCompletedAt`, but the configured Supabase database had not applied `20260701120000_add_document_upload_request_id`.

`prisma migrate status` also showed migration-history drift: the database had already applied `20260701120000_add_project_checklist_run_document_queued_status` and `20260701123000_add_document_processing_stage_attempts`, but those migration folders were missing from the local repository.

## Controlled Surface

- Restores the two missing migration folders from the pre-restore safe-point archive with SHA-256 checksums matching `_prisma_migrations`.
- Aligns Prisma schema and TypeScript status types with the deployed project checklist member-document queued lifecycle state.
- Aligns Prisma schema with the deployed document processing stage attempt table.
- Applies the pending upload idempotency migration to the configured database.

## Expected Impact

- `prisma migrate status` no longer reports local/database migration history divergence for the restored migrations.
- `Document.uploadRequestId` and `Document.uploadCompletedAt` exist in the configured database.
- Multi-file uploads can create document placeholders again and proceed to storage, project membership, audit, queueing, and processing stages.
- Project checklist member document rows can represent `QUEUED` before work starts.

## Verification

- Compare restored migration file checksums against `_prisma_migrations`.
- Run `prisma migrate deploy` against the configured database.
- Re-run `prisma migrate status`.
- Verify the expected upload columns and unique index exist.
- Run focused upload route tests and type checks where practical.
