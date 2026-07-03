# Checklist Finding Execution Status Change Control

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Checklist finding execution state | `prisma/migrations/20260622143000_add_checklist_finding_execution_status/migration.sql`, `prisma/schema.prisma`, `prisma/schema.post-cutover.prisma`, `prisma/schema.post-cleanup.prisma`, `src/lib/services/checklist-service.ts`, `src/lib/services/document-service.ts`, `src/types/api.ts` | Adds a non-null `ChecklistFinding.executionStatus` enum with default `COMPLETED` and an index for document-scoped execution state lookup. Existing findings are classified as completed by default. | Item-level technical failures need a first-class typed state instead of being represented only by `status = NEEDS_REVIEW` plus `qualityIssues`. This preserves review semantics while making execution failures queryable and explicit. |

Owner approval: approved by owner on 2026-06-22 with direction to replace the `NEEDS_REVIEW` plus `qualityIssues` limitation with a dedicated checklist-item execution state.

Rollout note: this migration is additive. Apply before deploying service code that writes `executionStatus = FAILED`; existing rows retain `COMPLETED`.
