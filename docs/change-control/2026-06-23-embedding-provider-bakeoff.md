# Embedding Provider Abstraction And Bake-Off

Date: 2026-06-23

Approval status: requested by owner on 2026-06-23 with instruction to keep Voyage as provider A, add provider B, and run a real bake-off. Provider B was corrected from the initial JIRA AI wording to Jina AI after the owner supplied Jina API key configuration.

## Controlled Surface

| Surface | Files | Impact | Reason |
| --- | --- | --- | --- |
| Embedding provider selection | `.env.example`, `src/lib/env.ts`, `src/lib/services/embedding-provider-service.ts`, `src/lib/services/rag-service.ts` | Adds `EMBEDDING_PROVIDER` with supported values `voyage` and `jina`; default remains `voyage`. | Keeps existing Voyage production behavior stable while allowing a controlled provider B comparison. |
| Jina AI provider config | `.env.example`, `src/lib/env.ts`, `src/lib/services/embedding-provider-service.ts` | Adds `JINA_API_KEY`, `JINA_EMBEDDING_ENDPOINT`, `JINA_EMBEDDING_MODEL`, and `JINA_EMBEDDING_DIMENSIONS`; validates dimensions against `DATABASE_EMBEDDING_VECTOR_DIMENSIONS`. | Jina provider calls are a new external provider dependency and must not write incompatible vectors into `DocumentChunk.embedding vector(1024)`. |
| Vector-space compatibility guard | `src/lib/services/rag-service.ts`, `src/lib/services/processing/document-processing-service.ts` | Embedding indexing records the provider in processing-stage metrics; Q&A refuses to query a document when the active provider differs from the provider that indexed the document. Legacy unlabelled indexes are treated as Voyage. | Prevents silently comparing query vectors against document vectors from a different embedding model/provider. |
| Provider bake-off | `package.json`, `scripts/run-embedding-bakeoff.ts` | Adds `npm run embedding:bakeoff`, which loads `.env.local`, makes real embedding calls to Voyage and Jina, validates vector dimensions, and reports latency/retrieval-separation metrics without printing secrets or raw vectors. | A provider comparison must exercise the same production provider abstraction instead of a mock path. |

## Operator Requirements

- Keep `VOYAGE_EMBEDDING_DIMENSIONS=1024` and `JINA_EMBEDDING_DIMENSIONS=1024`.
- Use `EMBEDDING_PROVIDER=voyage` for provider A or `EMBEDDING_PROVIDER=jina` for provider B.
- Use one active embedding provider for both document indexing and query embeddings.
- Changing the active provider requires re-indexing document chunks before Q&A can use those documents.
- Keep provider keys in `.env.local` or deployment secrets only.
- If a controlled proxy is required, set `JINA_EMBEDDING_ENDPOINT` to the approved server-owned endpoint while preserving the Jina-compatible request/response contract.
- Do not commit real provider keys or raw embedding vectors.

## Rollback

- Set `EMBEDDING_PROVIDER=voyage` to keep existing provider A behavior.
- Remove Jina env values from deployment secrets if provider B is rejected.
- Remove `scripts/run-embedding-bakeoff.ts` and the `embedding:bakeoff` package script if bake-off tooling is not approved for operator use.
