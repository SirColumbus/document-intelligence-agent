# Controlled Surface Change: Navigation Intent Cache

Date: 2026-07-02

Approval status: requested by owner on 2026-07-02 to reduce repeated workspace navigation loading states.

## Controlled Change

| Surface | Files | Change | Production risk | Approval decision |
| --- | --- | --- | --- | --- |
| Navigation behavior | `src/components/route-intent-link.tsx`, `src/components/app-shell-navigation.tsx`, `src/app/(workspace)/dashboard/projects/page.tsx`, `src/app/(workspace)/dashboard/documents/page.tsx`, `src/app/(workspace)/dashboard/projects/[projectId]/page.tsx`, `src/components/project-detail-view-switcher.tsx` | Workspace links keep automatic viewport prefetch disabled, but prefetch route payloads on focus, pointer enter, and pointer down. Authenticated shells also stagger a small idle warmup for core workspace routes, respecting save-data preferences. Project Home/Matrix tabs keep visited panels mounted so tab switches do not remount and refetch already-loaded content. The side navigation links directly to the current project matrix instead of redirecting through `/matrix`. | Intent and idle prefetch add server/API work when a user is authenticated and likely to navigate. Warmup must stay narrow, staggered, and save-data aware, and it must not bypass route auth or ownership checks. | Approved by current owner request to make navigation behave like cached application views. |
| Loading behavior | `src/app/(workspace)/dashboard/projects/page.tsx`, `src/app/(workspace)/dashboard/documents/page.tsx`, `src/app/(workspace)/dashboard/projects/loading.tsx`, `src/app/(workspace)/dashboard/documents/loading.tsx` | Project and document page chrome renders before list queries resolve. Route-level loading states now keep stable page chrome but avoid fake row/card skeletons that make small or empty datasets feel slow. | Streaming must not move private data into client-side persistence or bypass user-scoped service calls. Fallbacks must not show misleading fake private records. | Approved as a perceived-performance improvement with server-side data boundaries preserved. |
| Matrix data cache | `src/lib/client/project-matrix-cache.ts`, `src/components/project-matrix-view.tsx`, `src/components/project-checklist-run-panel.tsx`, `src/components/project-document-membership-actions.tsx`, `src/components/upload-documents-dialog.tsx` | Project matrix API responses are cached in the browser session by project id, reused across Matrix tab opens, and invalidated after project checklist starts, project source removal, project-mode uploads, and matrix review writes. | Stale matrix data could appear after writes if invalidation is missed. Cache is browser-local only; API routes still require the current user and project ownership. | Approved as a focused navigation-performance cache with write invalidation. |

## Security Requirements

- Authenticated workspace pages and APIs remain protected by the existing auth boundary.
- Project and document operations continue to validate `user.id` ownership on the server.
- The client cache stores only API responses already returned to the signed-in browser session.
- Mutations that can change project matrix rows must invalidate the matching project cache before refresh.
- Idle route warmup must run only from authenticated workspace shells and must stay bounded to core workspace navigation routes.

## Verification

Run before review-ready:

- `npm run typecheck`
- `npm run lint`
- `npm run test`
- `npm run build`
