# Project-Scoped Retrieval Boundary Change Control

Date: 2026-06-30

Approval status: approved by owner request "Task 3: Project-Scoped Retrieval Boundary" on 2026-06-30.

## Reason

Project retrieval must not expose chunks, answers, citations, cells, or trace evidence from documents outside the requesting user's current project membership.

## Controlled Surface

- Authorization behavior for project-scoped retrieval.
- Database vector search function `match_project_document_chunks`.
- Retrieval service checks for project ownership and current `ProjectDocument` membership before query embedding and vector search.
- Defensive row filtering rejects any vector search row whose project, project membership, or document id is outside the resolved owned scope.

## Expected Impact

- A project search can only rank chunks from documents owned by the user and attached to the requested project.
- Forged project ids and forged document ids fail with controlled not-found responses.
- Real empty projects return empty retrieval results without generating embeddings or producing citations.
- Single-document retrieval behavior remains unchanged.

## Verification

- Focused RAG service regression tests for project crossing, user crossing, unattached documents, forged ids, and empty projects.
- Migration regression tests for the SQL membership boundary.
- Full pre-review gates: typecheck, lint, test, build.
