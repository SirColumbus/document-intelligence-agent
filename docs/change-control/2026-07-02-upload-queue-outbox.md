# Upload Queue Outbox Change Control

Date: 2026-07-02

Approval status: approved by owner task request "Task 3: Move upload queue dispatch off the user request path with a durable outbox" on 2026-07-02.

## Reason

Document upload should return after processing intent is durably recorded, without waiting for the external Inngest send call. Processing reliability should remain strict: no upload-request local direct processing fallback, no dropped processing requests, and no duplicate processing state when dispatch is retried.

## Controlled Surface

- Adds a durable document processing queue outbox table for upload-created `document/process.requested` events.
- Moves upload queue dispatch from the upload request path to an Inngest cron dispatcher.
- Adds bounded attempts, stale-lock reclaim, retry scheduling, safe stored error text, and final failed state handling for dispatch failures.
- Keeps document processing stage creation and outbox event creation in one transaction.

## Expected Impact

- Upload responses return after the document, upload audit, queued processing stage, outbox row, queue audit, and upload completion timestamp are persisted.
- The dispatcher sends due outbox rows to Inngest and marks them completed after a successful send.
- Transient Inngest send failures remain retryable without exposing provider internals.
- Final dispatch failure marks the outbox row and queued document processing stage failed so the document has a visible failed processing state.

## Verification

- Focused upload route, document service, document queue outbox dispatcher, and queue health tests.
- Full pre-review gates: typecheck, lint, test, build.
