# Upload Idempotency Safe Retry Change Control

Date: 2026-07-01

Approval status: approved by owner request "ALRIGHT GO AHEAD. FIX IT SOLID" on 2026-07-01.

## Reason

Multi-file uploads should queue the full batch earlier without creating duplicate documents when a browser loses an upload response or retries a transient upload failure.

## Controlled Surface

- Storage behavior changes for document upload idempotency metadata on `Document.uploadRequestId` and `Document.uploadCompletedAt`.
- Database uniqueness for `Document.userId` and `Document.uploadRequestId` so replay is scoped to the authenticated owner.
- Upload route replay handling for completed uploads, in-progress uploads, mismatched replay payloads, queue failures, and failed placeholder upload retries.
- Client upload retry behavior for transient network failures, 5xx API failures, and controlled in-progress replay conflicts when an idempotency key is present.

## Expected Impact

- New dialog uploads send a per-file upload request id.
- Replaying the same upload request returns the existing document after the original upload reaches a terminal upload outcome.
- Replaying the same upload request with changed file metadata, display name, type, or description fails with a controlled conflict.
- Failed placeholder uploads can reuse the same document id only when storage cleanup left the row in a retry-safe pending state.
- Existing callers without an upload request id remain compatible and do not receive automatic retries.

## Verification

- Focused upload route, upload client, upload dialog, and document service tests.
- Full pre-review gates: typecheck, lint, test, build.
