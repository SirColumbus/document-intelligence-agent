# AGENTS.md

Private doc intelligence: intake -> extract -> agentic RAG -> findings -> matrix -> reports/export/evals.

Inspect first; focused diffs. AI grounded/typed/cited; parse JSON defensively.

Boundaries: `src/app` orchestration, `src/components` UI, `src/lib*` logic, `src/types` contracts, `prisma` schema.

Doc ops: auth+ownership.

Approval: deps/providers/env/auth/storage/public URLs/`any`/sensitive logs/direct `process.env` need owner OK+change-control before execution.

Review-ready: typecheck, lint, test, build.

Production Git: no direct `main` pushes. Commit only after verification and confirmed message; push feature branches; open PRs to `main`; merge only after CI/review are clean or explicitly accepted.
