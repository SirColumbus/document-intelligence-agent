# Signup Password Policy Simplification Change Control

Date: 2026-07-01

Approval status: approved by owner on 2026-07-01 with direction to reduce the signup password restrictions while keeping uppercase and number requirements.

## Controlled Change

| Surface | Files | Change | Production risk | Approval decision |
| --- | --- | --- | --- | --- |
| Auth behavior | `src/app/auth/auth-form.tsx`, `tests/unit/auth-form.test.tsx` | Signup password validation now requires 8-128 characters, at least one uppercase letter, and at least one number. The previous client-side lowercase and symbol checks were removed. | Easier signup reduces friction but allows weaker passwords than the prior policy. Supabase Auth remains the credential handler, passwords still go directly to Supabase from the browser client, and the app still avoids sending passwords through internal APIs. | Approved to reduce signup friction while retaining uppercase and number requirements. |

## Verification

Run before review-ready:

- `npm run typecheck`
- `npm run lint`
- `npm run test`
- `npm run build`
