# Supabase Private Bucket Cache Change Control

Approval status: approved by owner request "approved" on 2026-07-02.

## Controlled Surface

Storage behavior.

## Reason

Document uploads call `storePrivateFile()` once per file. Each call previously performed a Supabase Storage bucket metadata request before uploading, which added avoidable latency to repeated uploads in the same server process.

## Change

- Cache successful private-bucket assertions in `src/lib/services/storage-service.ts` using a module-local server-process cache keyed by Supabase URL and bucket.
- Share an in-flight bucket assertion promise for concurrent uploads targeting the same configured bucket.
- Keep the first bucket metadata check mandatory before upload.
- Do not cache failed bucket checks as success.
- Invalidate the cached assertion when upload fails so the next retry revalidates the bucket.

## Safety Notes

- Missing or public buckets still fail closed before upload.
- Upload and download responses still avoid public URLs and signed URLs.
- No new dependencies, providers, environment variables, auth behavior, storage bucket names, public URLs, or sensitive logs were introduced.
