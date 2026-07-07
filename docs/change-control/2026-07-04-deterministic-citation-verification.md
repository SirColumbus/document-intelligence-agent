# Deterministic Citation Verification First

Owner approval: requested by owner on 2026-07-04 with direction to make model citation-support audit selective after deterministic exact-quote verification.

| Surface | Files | Change | Production risk | Required approval decision |
| --- | --- | --- | --- | --- |
| Checklist citation-support provider usage | `src/lib/services/checklist-service.ts`, `tests/unit/checklist-service.test.ts` | Adds deterministic citation support classification in `modelJson`, skips the model citation-support batch for low-risk concise findings with exact owned quotes, and keeps strict mode available through `strictCitationSupportModel` to force model support checks. | Reduces model-provider calls for deterministic-safe findings while preserving review gating for missing quotes, high-risk/unknown-risk findings, low confidence, review statuses, rationale-heavy findings, unsupported citations, and strict/high-assurance runs. | Approved by owner request in this task. |

Verification:

- `npm run test -- tests/unit/checklist-service.test.ts --runInBand`
- `npm run typecheck`
- `npm run lint`
- `npm run test -- --runInBand`
- `npm run build`
