# Project Checklist Concurrency and Provider Backpressure

Date: 2026-07-03

Approval status: implemented under owner request to apply the strategic plan for project checklist fanout, Inngest concurrency, and Anthropic backpressure.

## Reason

Queued project checklist runs could promote every executable member document at once. Inngest only deduplicated by `projectRunDocumentId`, so a single project run could create many concurrent Anthropic-heavy workers for one user or environment.

Anthropic 429/provider saturation also flowed into checklist batch fallback paths, which could immediately fan out into per-question calls while the provider was already cooling down.

## Controlled Surface

- Centralizes checklist concurrency policy in `src/lib/services/processing/checklist-concurrency-policy.ts`.
- Sets queued project document scheduling to release only up to the configured per-project active document budget.
- Re-sends capped `STARTING_CHECKLIST` document events on scheduler passes so a lost enqueue acknowledgment cannot strand an active slot or exceed the project budget.
- Adds Inngest worker gates for global Anthropic checklist workers and per-user active checklist documents.
- Keeps duplicate project document events safe through the child checklist active-run key and lock path, including recovery from an active-run unique-key race.
- Keeps the in-process Anthropic request semaphore as the final local safety net.
- Classifies provider rate-limit exhaustion as retriable model-provider backpressure and prevents checklist batch fallback fanout for that condition.
- Logs sanitized provider cooldown/retry metrics only; prompts, document text, raw provider payloads, and provider secrets remain out of logs.

## Expected Impact

- Large project runs advance incrementally as member documents finish instead of enqueueing all documents at once.
- Multi-tenant checklist work is capped by user and environment-level Anthropic worker budgets.
- Provider 429/cooldown should retry/defer worker execution instead of marking checklist findings failed or multiplying model calls.

## Verification

- Unit coverage added for Inngest concurrency config shape.
- Unit coverage added for project scheduling slot limits and scheduler re-drive after document completion.
- Unit coverage added for re-sending `STARTING_CHECKLIST` rows when no project slots are free and capping re-sends when persisted active rows exceed the project budget.
- Unit coverage added for duplicate document-event active-run-key race recovery.
- Unit coverage added for Anthropic 429 backpressure avoiding item-level fallback fanout.
- Run `npm run typecheck`, `npm run lint`, targeted Jest, full `npm test`, and `npm run build` before production merge.
