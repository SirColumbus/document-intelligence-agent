import { DATABASE_EMBEDDING_VECTOR_DIMENSIONS } from "@/lib/env";

export type EmbeddingVector = number[];

export function validateEmbeddingVectorForStorage(embedding: unknown): EmbeddingVector {
  if (!Array.isArray(embedding)) {
    throw new Error("Embedding provider returned a non-array vector.");
  }

  if (embedding.length !== DATABASE_EMBEDDING_VECTOR_DIMENSIONS) {
    throw new Error(
      `Embedding vector dimension mismatch: expected ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}, received ${embedding.length}. A model or dimension change requires a database migration before persistence.`
    );
  }

  return embedding.map((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`Embedding provider returned a non-finite numeric value at index ${index}.`);
    }

    return value;
  });
}
