# AGENTS.md

Private doc intelligence: intake -> extract -> agentic RAG -> findings -> matrix -> reports/export/evals.

Boundaries: `src/app` orchestration, `src/components` UI, `src/lib*` logic, `src/types` contracts, `prisma` schema.

Operating mode: answer low-risk questions directly. For code work, inspect only the relevant files first, keep diffs focused, and scale verification to risk. Use full typecheck/lint/test/build for review-ready handoff or broad/high-risk changes.

Doc ops: auth+ownership.

Approval: deps/providers/env/auth/storage/public URLs/`any`/sensitive logs/direct `process.env` need owner OK+change-control before execution.

Review-ready: typecheck, lint, test, build.

Production Git: Work in branches; no direct `main` pushes; push feature branches; open PRs to `main`; merge only after CI/review are clean or explicitly accepted.
