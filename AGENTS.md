# AGENTS.md

Private doc intelligence: intake -> extract -> agentic RAG -> checklist findings -> cited matrix -> reports -> review/export -> scoring.

Current: upload/auth/private storage, chunks/embeddings, Claude Q&A+cites, audit, static review UI.

Inspect first; focused diffs. AI: grounded, typed, cited; parse JSON defensively.

Boundaries: `src/app` orchestrates; `src/components` renders; `src/lib*`, `src/types`, `prisma` own logic/contracts/schema.

Doc ops need auth+ownership.

Approval: no new dependencies, providers, env vars, auth behavior, storage behavior, public URLs, `any`, sensitive logs, or direct `process.env` without explicit owner approval before execution and a checked-in change-control record. When controlled production work is required, ask for owner approval with the reason and impact, then execute after approval.

Review-ready: typecheck, lint, test, build.

Git: no `main`; commit/push/PR/merge by approval.
