# Checklist Run Idempotency Lock Change Control

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Checklist run database lock fields | `prisma/migrations/20260621130000_add_checklist_run_idempotency_lock/migration.sql`, `prisma/schema.prisma`, `src/lib/services/checklist-service.ts` | Adds nullable `ChecklistRun` lock/idempotency columns and indexes used to prevent duplicate active checklist runs and allow workers to claim runs safely. | The checklist service writes `activeRunKey` when starting a run. Without this migration, checklist execution fails before findings can be queued. |

Owner approval: approved by owner on 2026-06-22 after runtime verification showed the connected database had applied `20260621120000_add_checklist_runs` and `20260621123000_harden_checklist_citation_integrity`, but not `20260621130000_add_checklist_run_idempotency_lock`.

Operator note: applied the existing migration SQL once to the connected Supabase database and recorded it in `_prisma_migrations` with checksum `610ec5696bb37238d0c45bf11ca8e8f2a2aa329fda892408eba9b178ed3523cc`.

Verification: confirmed `ChecklistRun` contains `activeRunKey`, `lockedAt`, `lockExpiresAt`, and `lockToken`; confirmed indexes `ChecklistRun_activeRunKey_key` and `ChecklistRun_status_lockExpiresAt_idx`; confirmed `_prisma_migrations` marks `20260621130000_add_checklist_run_idempotency_lock` as applied.
