# Jina Production Embedding Provider Change Control

Approval status: approved by owner during production deployment preparation on 2026-07-07 after confirming the project is using Jina instead of Voyage.

## Controlled Surfaces

| Surface | Files | Change | Risk |
| --- | --- | --- | --- |
| Embedding provider default | `.env.example`, `src/lib/env.ts` | Sets the documented and runtime fallback embedding provider to `jina`. | A missing `EMBEDDING_PROVIDER` now requires valid Jina configuration instead of Voyage configuration. |
| Provider secrets | Vercel environment variables | Production and preview deployments must define `JINA_API_KEY`; `JINA_EMBEDDING_ENDPOINT`, `JINA_EMBEDDING_MODEL`, and `JINA_EMBEDDING_DIMENSIONS` remain non-secret configuration. | Missing or mismatched Jina values will block embedding generation or vector search readiness. |
| Vector compatibility | `DATABASE_EMBEDDING_VECTOR_DIMENSIONS`, Prisma pgvector schema | Keeps Jina dimensions at `1024`, matching existing vector storage. | Existing chunks embedded with a different provider/model must be re-indexed before mixed-provider retrieval is trusted. |

## Required Deployment Settings

- `EMBEDDING_PROVIDER=jina`
- `JINA_API_KEY` set as a sensitive secret
- `JINA_EMBEDDING_ENDPOINT=https://api.jina.ai/v1/embeddings`
- `JINA_EMBEDDING_MODEL=jina-embeddings-v3`
- `JINA_EMBEDDING_DIMENSIONS=1024`

## Rollback

If Jina is unavailable or rejected in production, set `EMBEDDING_PROVIDER=voyage`, restore the Voyage env vars, and re-index document chunks with the active provider before relying on RAG answers.
