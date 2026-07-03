# Project Checklist Matrix Storage Change Control

Date: 2026-06-29

Approval status: approved through the Codex escalation prompt on 2026-06-29 before applying checked-in migrations to the connected Supabase database.

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Project checklist run storage | `prisma/migrations/20260629130000_add_project_checklist_runs/migration.sql`, `prisma/schema.prisma`, `src/lib/services/checklist-service.ts` | Adds `ProjectChecklistRun` and `ProjectChecklistRunDocument` tables, indexes, foreign keys, and membership-scope triggers for project-level checklist execution. | Project pages and project checklist routes query these tables after ownership-checking the project. Without the migration, Prisma raises `P2021` because `public.ProjectChecklistRun` does not exist. |
| Project matrix storage | `prisma/migrations/20260629140000_add_project_matrix_cells/migration.sql`, `prisma/migrations/20260629150000_add_project_matrix_cell_evidence/migration.sql`, `prisma/schema.prisma`, `src/lib/services/checklist-service.ts` | Adds persisted project matrix cells and cited evidence records scoped to project checklist runs, member documents, source findings, and document chunks. | Matrix rows must be grounded, reviewable, and protected against cross-project or stale-citation writes by database constraints and triggers. |

Rollout note: applied the existing migrations with `prisma migrate deploy` against the configured Supabase database, then regenerated Prisma Client from the corrected active schema.

Verification:

- `prisma migrate status` reported the database schema is up to date after applying `20260629130000_add_project_checklist_runs`, `20260629140000_add_project_matrix_cells`, and `20260629150000_add_project_matrix_cell_evidence`.
- A read-only Prisma verification confirmed delegates for `projectChecklistRun`, `projectChecklistRunDocument`, `projectMatrixCell`, and `projectMatrixCellEvidence`.
- A read-only `information_schema.tables` verification confirmed `ProjectChecklistRun`, `ProjectChecklistRunDocument`, `ProjectMatrixCell`, and `ProjectMatrixCellEvidence` exist in `public`.
