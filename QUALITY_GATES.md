# Quality Gates

This project treats quality as a product feature. The goal is to avoid AI-generated slop by requiring typed contracts, clear boundaries, tests, and measurable AI behavior.

## Code Quality

- No `any` types.
- No direct environment access in application code outside `src/lib/env.ts`.
- No anonymous API contracts hidden inside route handlers.
- No raw provider errors sent to the UI.
- No sensitive logs.
- No duplicated business rules across routes and components.
- No feature page without loading, empty, success, and error states.
- No experimental framework or runtime flags in production config.

## Required Commands

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

Run Playwright and evals for flows that touch the browser or AI behavior:

```bash
npm run test:e2e
npm run evals
```

## AI Quality

The AI system must be evaluated for:

- JSON validity.
- Document type classification accuracy.
- Field extraction accuracy.
- Hallucination and refusal behavior.
- Citation support once retrieval is added.
- Artifact format compliance.

## Performance Acceptance

`npm run evals` includes a deterministic performance acceptance gate for project checklist runs with 1, 7, and 13 documents. The gate uses safe mocked workflow phase timings only; it must not call real providers.

The JSON output includes:

- `gates.performance` - pass/fail status for the performance gate.
- `performance.thresholds` - fixed, per-document, and p95 limits for queue wait, retrieval, model, persistence, and total runtime.
- `performance.scenarios` - before/after phase timing comparisons for each document count.
- `performance.summary` - worst-case runtime, model p95, and total runtime improvement.

The performance gate fails when the after timing is slower than the before timing, exceeds a total threshold, or exceeds a p95 threshold.

## Review Checklist

- Is the code boring and readable?
- Are names specific and consistent?
- Are errors typed and user-safe?
- Are trust boundaries validated?
- Is ownership checked before data access?
- Can another engineer understand the file quickly?
