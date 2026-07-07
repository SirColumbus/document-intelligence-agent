# Project H Phase 0 Baseline

Captured: 2026-07-04T03:58:42Z

Scope: freeze the current Project H benchmark before behavior changes. The database reads were read-only and emitted only run IDs, statuses, counts, timing totals, token counts, provider/model labels, and aggregate costs.

## Working Tree

Branch: `feature/document-upload` tracking `origin/feature/document-upload`.

Pre-existing dirty state at capture:

- Modified: `AGENTS.md`, `prisma/schema.post-cleanup.prisma`, `prisma/schema.prisma`, `src/components/project-checklist-run-panel.tsx`, `src/inngest/functions/index.ts`, `src/inngest/functions/run-project-checklist-document.ts`, `src/inngest/registry.ts`, `src/lib/services/checklist-service.ts`, `src/lib/services/model-call-service.ts`, `src/lib/services/processing/document-processing-service.ts`, `src/lib/services/processing/run-timing-service.ts`, `src/lib/timing.ts`, `src/types/api.ts`, `tests/unit/checklist-service.test.ts`, `tests/unit/document-processing-service.test.ts`, `tests/unit/model-call-service.test.ts`, `tests/unit/project-checklist-run-panel.test.tsx`, `tests/unit/queue-health-route.test.ts`, `tests/unit/run-timing-service.test.ts`
- Untracked: `docs/change-control/2026-07-03-project-checklist-concurrency-backpressure.md`, `prisma/migrations/20260703143000_add_model_usage_timing_telemetry/`, `src/inngest/functions/recover-project-checklist-documents.ts`, `src/lib/services/processing/checklist-concurrency-policy.ts`, `tests/unit/inngest-checklist-concurrency.test.ts`

## Project H DB Baseline

Project: `Project H` (`cmr51ipxw0000zdzhil2qdxqw`)

Latest project checklist run: `cmr51pkoh008izdzhb73jhv5c`

- Status: `COMPLETED`
- Started: 2026-07-03T14:45:36.881Z
- Completed: 2026-07-03T14:47:04.178Z
- Wall-clock elapsed: 87,297 ms
- Documents: 3 total, 3 completed, 0 failed
- Questions: 18 total, 18 completed
- Findings: 12 verified, 6 missing evidence
- Citation support rate: 0.666666666666667
- Average confidence: 0.978333333333333
- Matrix output: 19 cells, 19 evidence rows, 13 citation-verified cells
- Timing rows: 51 completed, 0 failed
- Recorded phase duration total: 302,333 ms
- Tokens: 24,218 input, 4,647 output, 0 cache-creation input, 0 cache-read input
- Estimated model cost: 0.141063 USD
- Retrieval: 48 retrieved chunks
- Persisted citations: 19

## Run Phase Timings

| Phase | Count | Total ms | Avg ms | P95 ms | Tokens / counts |
| --- | ---: | ---: | ---: | ---: | --- |
| `provider_latency` | 6 | 81,653 | 13,608.8 | 20,898.75 | 24,146 input, 4,575 output, 0 cache, 0 retries, `anthropic` / `claude-sonnet-4-6`, 0.141063 USD |
| `model_document_checklist_batch` | 3 | 72,954 | 24,318.0 | 34,574.7 | 18 findings |
| `citation_support_batch` | 3 | 38,723 | 12,907.7 | 14,578.1 | 18 checklist candidates |
| `finding_persistence_batch` | 18 | 28,300 | 1,572.2 | 2,256 | 18 findings, 19 citations |
| `project_queue_wait` | 3 | 27,591 | 9,197.0 | 9,987 | document queue wait |
| `provider_slot_wait` | 3 | 23,696 | 7,898.7 | 12,488.3 | `anthropic` / `claude-sonnet-4-6` |
| `retrieval_batch` | 3 | 13,687 | 4,562.3 | 5,344.5 | 48 retrieved chunks |
| `matrix_persistence` | 3 | 10,516 | 3,505.3 | 4,360.6 | 18 findings |
| `project_document_claim_wait` | 3 | 5,213 | 1,737.7 | 2,515 | worker claim wait |
| `provider_retry_count` | 6 | 0 | 0 | 0 | 0 retries |

## Per-Document Timings

| Project run document | Status | Elapsed ms | Citation support | Key phases |
| --- | --- | ---: | ---: | --- |
| `cmr51pkoi008lzdzh9lb9mos0` | `COMPLETED` | 53,699 | 0.833333333333333 | provider latency 21,540 ms; model batch 16,911 ms; citation support 10,958 ms; retrieval 3,922 ms; provider slot wait 4,597 ms; matrix persistence 4,430 ms; queue wait 8,257 ms |
| `cmr51pkoi008kzdzhlvdrpmc2` | `COMPLETED` | 58,660 | 0.833333333333333 | provider latency 26,562 ms; model batch 19,830 ms; citation support 14,752 ms; retrieval 4,305 ms; provider slot wait 5,876 ms; matrix persistence 3,736 ms; queue wait 10,067 ms |
| `cmr51pkoi008mzdzht8611zwk` | `COMPLETED` | 72,530 | 0.333333333333333 | provider latency 33,551 ms; model batch 36,213 ms; citation support 13,013 ms; retrieval 5,460 ms; provider slot wait 13,223 ms; matrix persistence 2,350 ms; queue wait 9,267 ms |

Per-document rollup: average elapsed 61,629.7 ms; p95 elapsed 71,143 ms; first document started 2026-07-03T14:45:47.258Z; last document completed 2026-07-03T14:47:01.898Z.

## Test Baseline

Targeted command:

```bash
npm run test -- tests/unit/checklist-service.test.ts tests/unit/model-call-service.test.ts tests/unit/timing.test.ts tests/unit/run-timing-service.test.ts tests/unit/project-checklist-run-route.test.ts tests/unit/project-checklist-run-panel.test.tsx tests/unit/document-processing-service.test.ts tests/unit/inngest-checklist-concurrency.test.ts --runInBand
```

Result: failed on the current dirty branch.

- Suites: 7 passed, 1 failed, 8 total
- Tests: 148 passed, 7 failed, 155 total
- Failing suite: `tests/unit/checklist-service.test.ts`
- Failing cases:
  - `executes checklist questions with the default bounded concurrency`
  - `keeps automated checklist batch prompts compact when retrieval has a strong match`
  - `keeps full batch context when retrieval does not have a strong top match`
  - `runs the phase 1 contract fixture through the checklist service and persists cited findings`
  - `persists a missing evidence finding when retrieval returns no chunks`
  - `falls back when a batch result cites a shared source not assigned to that question`
  - `skips already persisted checklist findings on retry`

Eval command:

```bash
npm run evals
```

Result: passed.

- Overall status: `passed`
- Gates: checklist quality `passed`, performance `passed`
- Checklist fixture count: 1
- Expected findings: 6
- Candidate findings: 6
- JSON validity: 1
- Document type accuracy: 1
- Field extraction accuracy: 1
- Hallucination rate: 0
- Citation support rate: 1

Performance eval summary:

- Fixture source: `deterministic-workflow-phase-timings-v1`
- Scenarios: 1, 7, and 13 documents; 3/3 passed
- Worst after total runtime: 7,562 ms
- Worst after model p95: 722 ms
- Worst total runtime improvement rate: 0.618

Scenario totals:

| Scenario | Before ms | After ms | Improvement |
| --- | ---: | ---: | ---: |
| 1 document | 3,038 | 1,159 | 0.618 |
| 7 documents | 17,237 | 4,373 | 0.746 |
| 13 documents | 31,634 | 7,562 | 0.761 |
