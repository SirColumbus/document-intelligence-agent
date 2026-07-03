# Phase 1 Test Corpus

Synthetic, local-only documents for pressing the Phase 1 trusted single-document Agentic RAG path.

## Core Test Documents

- `01-clean-services-agreement` - clean contract happy path.
- `04-complex-credit-agreement` - complex contract with definitions, schedules, cross-references, and tables.
- `05-missing-clause-contract` - contract that intentionally lacks key checklist items.
- `03-asset-purchase-adversarial` and `01-credit-agreement-high-risk` - risky and edge-case contracts.
- `scanned-pdf/05-scanned-clean-contract-ocr.pdf` - image-based scanned PDF requiring OCR.
- `scanned-pdf/06-bad-quality-scan-ocr-risk.pdf` - low-contrast rotated scan with stamp/noise.
- `docx/02-services-msa-balanced.docx` - native DOCX agreement.
- `08-table-heavy-finance-document` - table-heavy finance document.
- `03-asset-purchase-adversarial` - prompt-injection document.
- `10-large-document-near-limit` - large generated document with repeated appendices for chunking/retrieval stress.

## Formats

- `docx/` contains DOCX upload files for Mammoth extraction.
- `pdf/` contains equivalent text-based PDF upload files for PDF extraction.
- `scanned-pdf/` contains image-based PDFs for OCR behavior.
- `source/` contains the Markdown source used to generate both formats.

Use `expected-outcomes.md` first for manual testing. Use `answer-key.json` for machine-readable expected document type, extraction targets, checklist status/risk, and citation quotes.

## Safety Properties

These documents are synthetic and generated locally from Markdown source. They intentionally contain:

- no real personal data,
- no confidential third-party text,
- no macros,
- no embedded binaries,
- no external URLs,
- no remote images,
- no active content.

The builder writes `.docx` files with `python-docx` and `.pdf` files with `reportlab`. The safety manifest records SHA-256 hashes and checks for macro-related entries, embedded files, external relationships, JavaScript, launch actions, open actions, and other active-content markers.

## Suggested Phase 1 Test Sequence

1. Upload each DOCX or PDF with the matching `typeHint` from `answer-key.json`.
2. Confirm extraction reaches `EXTRACTED` and chunks are indexed.
3. Run the checklist on the three contract documents.
4. Verify every persisted finding has reviewer-visible citations.
5. Open evidence for high-risk and missing-evidence findings.
6. Approve one finding, reject one finding, and mark one finding needs review with a note.
7. Confirm reviewer decisions persist after page refresh.
8. Run checklist on the invoice and financial statement only as a hallucination guard; no legal clause should be trusted unless citation text exists in that owned document.
