# Controlled Surface Change: Dashboard Auth Fast Path

Date: 2026-06-19

Approval status: approved by owner on 2026-06-19 in response to the dashboard performance investigation.

## Controlled Change

| Surface | Files | Change | Production risk | Approval decision |
| --- | --- | --- | --- | --- |
| Auth behavior | `src/lib/auth/supabase-server.ts`, `tests/unit/supabase-server.test.ts` | Server-side `getCurrentUser()` now accepts the existing signed app-session cookie before falling back to Supabase access-token validation. Trusted proxy headers remain the first source. | The app session is a local identity trust path. Incorrect validation could authenticate a spoofed or stale user, so invalid, missing, and expired local sessions must deny or fall back safely. | Approved to reduce protected page render latency by avoiding an unnecessary Supabase Auth network call on dashboard navigation. |

## Design

The server user resolution order is now:

1. Fresh trusted proxy headers signed by the server secret.
2. Signed app-session cookie verified with the same server secret and expiry checks.
3. Supabase access-token validation as the network fallback.

The signed app-session cookie already existed and was already trusted by `src/proxy.ts` for protected route forwarding. This change aligns `getCurrentUser()` with that established trust boundary when a server component does not receive forwarded identity headers.

## Security Requirements

- Missing trusted headers must not authenticate a user by themselves.
- Spoofed trusted headers without a valid signature must be rejected.
- Invalid app-session cookies must not default-allow.
- Expired app-session cookies must not default-allow.
- Invalid app-session cookies may fall back to Supabase access-token validation when an access token exists.
- No Supabase service-role key, access token, refresh token, or session payload may be logged or exposed to client code.

## Verification

Run before review-ready:

- `npm run typecheck`
- `npm run lint`
- `npm run test`
- `npm run build`

