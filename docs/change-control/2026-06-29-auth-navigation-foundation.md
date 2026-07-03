# Controlled Surface Change: Auth Navigation Foundation

Date: 2026-06-29

Approval status: approved by owner on 2026-06-29 with direction to clean up foundational auth/navigation performance issues.

## Controlled Change

| Surface | Files | Change | Production risk | Approval decision |
| --- | --- | --- | --- | --- |
| Auth behavior | `src/lib/auth/supabase-server.ts`, `src/proxy.ts`, `tests/unit/supabase-server.test.ts`, `tests/unit/proxy.test.ts` | `getCurrentUser()` is wrapped in React request caching so repeated server reads during one render share one trusted resolution path. Proxy protection now covers all workspace page routes, including `/matrix` and `/settings`, and the remaining authenticated workspace API prefixes. | Incorrect caching or matcher drift could reuse identity too broadly or leave protected routes gated only deeper in the render tree. The resolver must remain request-scoped and must still reject missing, spoofed, invalid, and expired sessions. | Approved to remove duplicate auth work during protected navigation while keeping server-side route protection and ownership checks. |
| Navigation behavior | `src/components/app-shell-navigation.tsx`, `src/app/(workspace)/dashboard/projects/page.tsx`, `src/app/(workspace)/dashboard/projects/[projectId]/page.tsx`, `src/app/(workspace)/dashboard/pipelines/page.tsx`, `tests/unit/app-shell-navigation.test.tsx` | Workspace links keep `next/link` client navigation but disable automatic prefetch for dynamic authenticated routes that would otherwise fan out into server auth/data renders. Side-nav active state updates optimistically on normal left-click navigation while the server route resolves. | Disabling prefetch trades speculative route warming for fewer background server auth/data renders. Optimistic active state must not hijack modified-click, new-tab, or prevented navigation events. Click navigation remains server-protected and route-driven. | Approved to stop idle/viewport prefetch from triggering dynamic authenticated server work before user intent and to make accepted navigation intent visible immediately. |
| Route streaming | `src/app/(workspace)/dashboard/projects/page.tsx`, `src/app/(workspace)/dashboard/projects/loading.tsx`, `src/app/(workspace)/dashboard/projects/[projectId]/page.tsx`, `src/app/(workspace)/dashboard/pipelines/page.tsx`, `src/app/(workspace)/dashboard/pipelines/loading.tsx`, `src/app/(workspace)/dashboard/runs/page.tsx`, `src/app/(workspace)/dashboard/runs/loading.tsx` | Projects, Pipelines, Runs, and project detail now render authenticated route shells before secondary DB-backed sections resolve. Data sections stream behind Suspense fallbacks, and route-level loading files provide instant shells during App Router segment transitions. Project detail still blocks on the owned project lookup because that query enforces ownership and supplies the header. | Incorrect splitting could accidentally move protected data into client-side fetching or create misleading loading/empty states. The shell must remain server-authenticated and list queries must stay scoped to `user.id`. Loading files must not display private data. | Approved to make workspace navigation feel immediate while keeping private data fetching server-side and ownership-scoped. |

## Design

Server user resolution still follows the approved order:

1. Fresh trusted proxy headers signed by the server secret.
2. Signed app-session cookie verified with expiry checks.
3. Supabase access-token validation as the network fallback.

The change only dedupes repeated auth calls inside the same server render request and streams DB-backed route content behind authenticated shells. It does not introduce client-trusted authorization and does not remove server-side checks from pages, APIs, services, or ownership-scoped document/project operations.

## Security Requirements

- Missing trusted headers must not authenticate a user.
- Spoofed trusted headers without a valid signature must be rejected.
- Invalid or expired local app-session cookies must not default-allow.
- Authenticated workspace pages should be caught at the proxy boundary before deeper route rendering.
- Protected workspace API routes should return controlled unauthorized responses before handler execution when no valid session exists.
- No Supabase service-role key, access token, refresh token, or session payload may be logged or exposed to client code.

## Verification

Run before review-ready:

- `npm run typecheck`
- `npm run lint`
- `npm run test`
- `npm run build`
