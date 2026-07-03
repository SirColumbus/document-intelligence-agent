# Storage Cleanup Operator Runbook

Date: 2026-06-18

This runbook covers private blob cleanup tasks created when a document is deleted. It is for authorized operators with production database and storage access.

## Normal Operation

Document deletion creates a `StorageCleanupTask` row in the same transaction that deletes the owned `Document` row. The delete route attempts cleanup immediately. The scheduled Inngest `storage-cleanup` function retries pending or stale processing tasks every 15 minutes.

Terminal failures are retained as `FAILED` rows for operator review. They are not retried automatically after the maximum attempt count.

## Inspect Failed Cleanup Tasks

Run:

```bash
npm run storage-cleanup:failed
```

To limit output:

```bash
npm run storage-cleanup:failed -- --limit 25
```

The command is read-only. It prints JSON with `id`, `userId`, `documentId`, `storagePath`, `attempts`, `lastError`, `createdAt`, and `updatedAt`.

## Investigate

For each failed task:

1. Confirm the configured Supabase storage bucket exists and is private.
2. Confirm the application service role can remove objects from that bucket.
3. Check whether the `storagePath` object still exists.
4. If the object is already absent, mark the cleanup task complete.
5. If the object exists and access is fixed, reset the task to retry.
6. If removal still fails, keep the row failed and escalate with the task id and storage provider error from operational logs.

## Manual SQL

Mark a task complete only after confirming the object no longer exists:

```sql
UPDATE "StorageCleanupTask"
SET
  status = 'COMPLETED',
  "completedAt" = NOW(),
  "lockedAt" = NULL,
  "lastError" = NULL,
  "updatedAt" = NOW()
WHERE id = '<task_id>'
  AND status = 'FAILED';
```

Retry a failed task after fixing bucket permissions or transient provider issues:

```sql
UPDATE "StorageCleanupTask"
SET
  status = 'PENDING',
  "lockedAt" = NULL,
  "lastError" = NULL,
  "updatedAt" = NOW()
WHERE id = '<task_id>'
  AND status = 'FAILED';
```

Do not recreate a `Document` row from a cleanup task. The task stores a deleted document id only to support cleanup tracing.

## Production Readiness Check

Before marking document deletion production-ready:

- `npm run storage-cleanup:failed` works against the target database.
- The Inngest `storage-cleanup` function is visible and active for the deployed `/api/inngest` endpoint.
- Operators know where to inspect provider-side deletion failures.
- Failed task count is monitored during release verification.
