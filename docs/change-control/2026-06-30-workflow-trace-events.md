# Workflow Trace Events Change Control

Date: 2026-06-30

Approval status: approved by the owner request to rectify unfinished Task 7 and Task 8 work in this Codex thread on 2026-06-30 before implementing the checked-in migration.

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Workflow trace storage | `prisma/migrations/20260630183000_add_workflow_trace_events/migration.sql`, `prisma/migrations/20260630190000_harden_workflow_trace_event_scope/migration.sql`, `prisma/schema.prisma`, `src/lib/services/checklist-service.ts` | Adds durable trace events scoped by owner, project, project run, project run document, project document snapshot id, document, source finding, matrix cell, and checklist question. Lifecycle events are ordered by sequence and timestamp, and cell-scoped trace rows are database-validated against the owned project matrix cell snapshot scope. | Task 7 requires reviewable lifecycle trace events from source document extraction/indexing through retrieval, model evaluation, citation verification, and reviewer decision. Audit events alone were not cell-scoped and did not represent retrieval/model/citation stages. |

Rollout note: apply both workflow trace migrations before relying on project matrix trace lookups in deployed environments, then regenerate Prisma Client from the active schema.

Verification planned:

- `npm run prisma:generate`
- Focused unit tests for project matrix trace service/route and matrix UI
- Review-ready gates before handoff where feasible: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`
