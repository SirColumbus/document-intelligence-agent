# Project Checklist Orchestration And DB Pressure Change Control

Date: 2026-07-02

Approval status: approved by owner request "implement ours like that, exactly the way it is" on 2026-07-02.

## Reason

Project checklist runs should follow the bounded orchestration strategy used in the reviewed implementation: run a small number of project documents at the same time, keep checklist quality and citation logic intact, bulk-save matrix data, and keep optional/background work from blocking or competing with checklist-critical work.

## Controlled Surface

- Project checklist member document orchestration now executes queued member snapshots through the existing bounded concurrency worker.
- Project checklist member rows transition from queued to running only when their document checklist work starts.
- Document processing recovery backs off on transient database saturation and defers remaining work to the next scheduled recovery run.
- Storage cleanup batch processing backs off on transient database saturation and defers remaining cleanup tasks instead of failing the cron run.

## Expected Impact

- Fresh project checklist runs can process member documents two at a time instead of leaving queued snapshots idle.
- Per-document checklist retrieval, prompts, model settings, citation verification, matrix evidence, auth, and ownership checks remain unchanged.
- Matrix cells, evidence, and trace events continue to use existing bulk persistence.
- Optional metadata extraction remains outside the ready-for-checklist path.
- Background cleanup and recovery jobs reduce noisy failures when Prisma reports transient connection or pool pressure.

## Verification

- Focused unit tests for project checklist concurrency, document recovery DB backoff, and storage cleanup DB backoff.
- Full pre-review gates: typecheck, lint, test, build.
