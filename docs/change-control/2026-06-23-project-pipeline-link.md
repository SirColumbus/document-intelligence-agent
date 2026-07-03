# Project Pipeline Link Change Control

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Project records and pipeline attachment | `prisma/migrations/20260623131000_add_projects/migration.sql`, `prisma/schema.prisma`, `prisma/schema.post-cutover.prisma`, `prisma/schema.post-cleanup.prisma`, `src/lib/services/project-service.ts`, `src/app/api/projects/route.ts`, `src/app/api/documents/upload/route.ts`, `src/components/create-pipeline-dialog.tsx`, `src/app/(workspace)/dashboard/projects/page.tsx`, `src/app/(workspace)/dashboard/pipelines/page.tsx` | Adds a first-class owner-scoped `Project` table and nullable `Document.projectId` relation. Existing pipelines remain valid with no project. New pipelines can attach to one owned project during creation. | Projects must be real persisted records, not inferred from existing pipelines or hardcoded UI examples. Pipeline creation needs an explicit optional project attachment while preserving ownership checks. |

Owner approval: requested by owner on 2026-06-23 with direction that projects are separate records and each pipeline should attach to one project under the pipeline table.

Rollout note: this migration is additive and has been applied with `prisma migrate deploy`. Restart the Next dev server after `npm run prisma:generate` so the app loads the regenerated Prisma Client.
