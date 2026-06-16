# AGENTS.md

Document intelligence workflow. Inspect first; keep diffs focused.

Build a private document operations system, not a chatbot: upload -> storage -> OCR -> extraction -> status tracking -> versioned artifacts -> grounded Q&A -> export -> audit/evals.

Act quickly, avoid wasting tokens, and keep responses as brief as the task allows. Follow existing boundaries: `src/app` orchestrates, `src/components` renders UI, `src/lib/services` wraps operations/providers, `src/lib` holds shared utilities, `src/types` owns contracts, `prisma` owns schema.

No new packages, providers, env vars, auth/persistence changes, `any`, public file URLs, sensitive logs, direct `process.env` outside `src/lib/env.ts`, or UI persistence access without approval. Always auth-check and ownership-check document operations.

AI outputs must be grounded, typed, JSON-parsed defensively, and never trusted raw. Explain key system concepts plainly when useful.

Before change tasks, give a concise step rundown, then implement. Before review-ready: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`.

Never work or commit directly on `main`; use `feature/*`, `fix/*`, or `chore/*`. Never commit without confirmed message. Push/PR/CI/Greptile only when ready for `main`; merge only when clean and approved.
