# RAG Vector 1024 Production Repair Change Control

Approval status: requested by owner on 2026-06-18 to apply the strong production
fix for the Voyage/pgvector dimension mismatch.

## Controlled surface

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Database vector storage | `prisma/manual_migrations/20260618128000_repair_document_chunk_embedding_1536_to_1024.sql`, `prisma/manual_migrations/20260618128500_cleanup_document_chunk_embedding_1536.sql`, `prisma/manual_migrations/20260618126000_verify_document_chunk_vector_search_ready.sql`, `docs/production-rag-vector-runbook.md` | Production `DocumentChunk.embedding vector(1536)` drift is repaired to `vector(1024)` with old vectors retained as `embedding1536` during rollback/audit and explicitly cleaned up later; Q&A readiness fails until replacement 1024-dimensional embeddings are present. | App code and Voyage config use `voyage-4-lite` at 1024 dimensions, and pgvector cannot safely insert or search 1024-dimensional query vectors against `vector(1536)` storage. |
| Runtime RAG gate | `src/lib/services/rag-service.ts` | Chunk indexing refuses to generate embeddings unless DB storage is `vector(1024)`; Q&A refuses to generate query embeddings unless schema, search function, HNSW index, and re-embedded chunks are ready. | Prevents production Q&A/RAG from spending provider calls or failing unsafely while DB dimension drift remains. |

## Operator requirements

- Keep `VOYAGE_EMBEDDING_MODEL=voyage-4-lite`.
- Keep `VOYAGE_EMBEDDING_DIMENSIONS=1024`.
- Do not convert legacy 1536-dimensional embeddings into 1024-dimensional
  embeddings.
- Re-embed existing chunks with Voyage after the repair migration.
- Run `20260618126000_verify_document_chunk_vector_search_ready.sql` before
  enabling production Q&A.
