# Project Checklist Run Document Phases

Date: 2026-07-03

Approval status: approved by owner request "approved" on 2026-07-03 after root-cause analysis of the Project Alpha checklist failure.

## Reason

Project Alpha checklist execution failed after `0/5` documents because the checked-in service writes `ProjectChecklistRunDocument.status = RUNNING_CHECKLIST`, but the configured database enum only contained `QUEUED`, `RUNNING`, `COMPLETED`, and `FAILED`.

Postgres rejected the worker update with enum error `22P02`, leaving the project run failed and creating orphaned single-document `ChecklistRun` rows that remained `RUNNING` without findings.

## Controlled Surface

- Applies checked-in migration `prisma/migrations/20260702170000_add_project_checklist_run_document_phases/migration.sql` to the configured database.
- Expands `ProjectChecklistRunDocumentStatus` into durable resume phases: `STARTING_CHECKLIST`, `RUNNING_CHECKLIST`, `CHECKLIST_COMPLETED`, and `MATRIX_PERSISTING`.
- Keeps existing `QUEUED`, `COMPLETED`, and `FAILED` states, mapping legacy `RUNNING` rows during migration.

## Expected Impact

- Project checklist member-document workers can persist their phase transitions without Postgres enum rejection.
- Project checklist runs can link child document checklist runs through `documentRunId` and proceed to checklist execution and matrix persistence.
- `prisma migrate status` reports the configured database is aligned with the checked-in migrations.

## Verification

- `prisma migrate deploy` applied `20260702170000_add_project_checklist_run_document_phases` successfully against the configured database.
- `prisma migrate status` reports the configured database schema is up to date.
- Read-only enum verification confirmed `ProjectChecklistRunDocumentStatus` contains `QUEUED`, `STARTING_CHECKLIST`, `RUNNING_CHECKLIST`, `CHECKLIST_COMPLETED`, `MATRIX_PERSISTING`, `COMPLETED`, and `FAILED`.
- A rollback-only scoped update verified that a Project Alpha run document can now transition to `RUNNING_CHECKLIST`.
- Project Alpha still retains the historical failed project run and five unlocked single-document `ChecklistRun` rows created by the failed pre-migration attempt; decide separately whether to retry or clean those rows.
