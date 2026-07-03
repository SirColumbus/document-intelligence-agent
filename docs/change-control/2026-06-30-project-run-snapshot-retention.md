# Project Run Snapshot Retention Change Control

Date: 2026-06-30

Approval status: approved by owner request "ok fix it" on 2026-06-30.

## Reason

Project checklist run history must remain reviewable as it ran, even if a document is later removed from the project membership list.

## Controlled Surface

- Storage behavior changes for `ProjectChecklistRunDocument.projectDocumentId`, `ProjectMatrixCell.projectDocumentId`, and `ProjectMatrixCellEvidence.projectDocumentId`.
- Prisma schema removes live `ProjectDocument` relations from historical run/matrix records while retaining scalar snapshot ids.
- Database migration drops live membership foreign keys that previously nulled or cascaded historical project run records.
- Trigger validation continues to enforce project ownership, document ownership, run scope, finding scope, citation scope, and chunk scope.

## Expected Impact

- New project checklist runs still require current owned project document membership at creation.
- Existing project run documents, matrix cells, and evidence keep the captured membership id after membership removal.
- Documents from another project or another user remain rejected by creation-time membership checks and source-proof triggers.

## Verification

- Focused checklist service and migration regression tests.
- Full pre-review gates: typecheck, lint, test, build.
