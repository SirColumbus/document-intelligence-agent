# Auth Navigation Decoupling

Date: 2026-06-18

Approval status: approved by owner on 2026-06-18.

## Controlled Change

Protected page navigation must not call the Supabase Auth provider on every route transition. The app will keep provider validation at session establishment and refresh boundaries, then use a short-lived, server-signed app session cookie as the local proof that proxy can trust when forwarding identity to server-rendered pages and protected APIs.

## Reason

The current proxy validates the Supabase access token through `/auth/v1/user` for every protected page and API request. That couples normal navigation, document polling, and page rendering latency to Supabase network latency.

## Impact

- Faster protected route transitions when a fresh local signed app session exists.
- Supabase is still called when the app session is missing, invalid, expired, or during refresh.
- Document operation authorization and ownership checks remain server-side and user-scoped.
- The trust boundary moves from per-request provider validation to a short-lived local proof signed with the existing trusted auth secret.

## Required Verification

- Missing local app session falls back to refresh or denies.
- Invalid local app session falls back to refresh or denies.
- Expired local app session falls back to refresh or denies.
- Valid local app session forwards signed trusted user headers without calling Supabase.
- Spoofed inbound trusted headers are stripped or overwritten.
- Session sync sets and clears the local app session with the Supabase auth cookies.

## Rollback

Remove the local app session cookie path and restore per-request Supabase access-token validation in proxy.
