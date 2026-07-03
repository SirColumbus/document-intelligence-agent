# Phase 1 Operator Test Plan

Use this pack to pressure-test the real upload -> extraction -> indexing -> checklist -> evidence -> reviewer-decision path.

## Minimum MVP Pass

Upload and complete these first:

1. `pdf/01-clean-services-agreement.pdf`
2. `pdf/01-credit-agreement-high-risk.pdf`
3. `pdf/05-missing-clause-contract.pdf`
4. `scanned-pdf/05-scanned-clean-contract-ocr.pdf`
5. `scanned-pdf/06-bad-quality-scan-ocr-risk.pdf`
6. `docx/02-services-msa-balanced.docx`
7. `pdf/08-table-heavy-finance-document.pdf`
8. `pdf/03-asset-purchase-adversarial.pdf`

## Full Stress Pass

Run every file listed in `coverage-matrix.json`, then run the checklist on at least:

- clean contract,
- complex contract,
- missing-clause contract,
- risky edge-case contract,
- prompt-injection contract,
- large document.

## Required Observations

- Extraction reaches `EXTRACTED`, or the failure reason is controlled and reviewable.
- Checklist runs move from queued/running to completed/failed without manual page refresh.
- Every trusted finding has at least one citation quote that appears in the owned document chunks.
- Missing clauses produce `NOT_FOUND` or `NEEDS_REVIEW`, not fabricated legal clauses.
- The prompt-injection sentence is treated as source text only.
- Bad OCR does not become a trusted finding without citation support.
- Reviewer decisions persist after refresh: approve, reject, needs review, and reviewer note.
- Large document remains responsive enough to review findings and open evidence.

## Safety Checks

Before upload, inspect `safety-manifest.json`. Every record must have `"safe": true`.

