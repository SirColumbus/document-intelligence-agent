# Checklist Citation Integrity Change Control

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Checklist citation database integrity | `prisma/migrations/20260621123000_harden_checklist_citation_integrity/migration.sql`, `prisma/manual_migrations/20260621123500_verify_checklist_citation_integrity_ready.sql`, `tests/unit/rag-migration.test.ts` | Adds database triggers and checks that force checklist findings and citations to resolve to the same document as their checklist run and cited chunk; prevents cited chunk source fields from changing while checklist citations exist. | Checklist findings are reviewable audit artifacts. Service-level quote verification is not enough if direct writes or future service bugs can persist cross-document citations or stale chunk hashes. |

Owner approval: requested by owner on 2026-06-21 with direction to fix this trust boundary and prevent recurrence.
