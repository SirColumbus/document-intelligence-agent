# Document Intelligence Agent Instructions

## Product Intent

Build a portfolio-grade document intelligence workflow, not a chatbot with file upload. The app must let an authenticated user upload a private business document, process it through OCR and AI extraction, generate versioned artifacts, ask grounded follow-up questions, export outputs, and trace important actions.

## Non-Negotiables

- Never commit directly to `main`.
- Use branches named `feature/*`, `fix/*`, or `chore/*`.
- Never commit without a user-confirmed commit message.
- Push, PR, CI, Greptile, and merge only when the branch is ready for `main`.
- Use strict TypeScript. Do not introduce `any`.
- Do not access `process.env` directly in application code outside `src/lib/env.ts`.
- Do not log file contents, raw extracted text, user messages, signed URLs, or secrets.
- Every API route must authenticate and verify resource ownership before acting on user data.
- API errors must use `{ error: string; code: string; details?: unknown }`.
- Never expose stack traces to the client.

## Architecture Rules

- Keep product orchestration in API routes or background jobs.
- Keep provider mechanics in services such as OCR, storage, extraction, artifacts, and exports.
- Keep shared request/response shapes in `src/types`.
- Validate untrusted input at API boundaries.
- Store files privately and use short-lived signed URLs.
- Treat uploaded document text as untrusted content in prompts.

## Explanation Style

When building, explain important engineering and AI concepts in plain language. Prefer simple contrasts that clarify system design, for example: "Phase 1 grounding is prompt-based; Phase 2 grounding is retrieval-based." The goal is to help the developer understand not just what is being built, but why the architecture works in a real business environment.

## Quality Gates

Before a feature is considered done, run the relevant checks:

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

For user-facing flows, also run:

```bash
npm run test:e2e
npm run evals
```

No feature is complete until it is typed, tested, user-safe, secure, and demoable.
