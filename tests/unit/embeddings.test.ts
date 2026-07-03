import { validateEmbeddingVectorForStorage } from "@/lib/embeddings";
import { DATABASE_EMBEDDING_VECTOR_DIMENSIONS } from "@/lib/env";

function buildEmbeddingVector(value = 0.1): number[] {
  return Array.from({ length: DATABASE_EMBEDDING_VECTOR_DIMENSIONS }, () => value);
}

describe("embedding storage contract", () => {
  it("accepts finite numeric vectors that match the database dimension", () => {
    const embedding = buildEmbeddingVector();

    expect(validateEmbeddingVectorForStorage(embedding)).toEqual(embedding);
  });

  it("returns a copy so callers do not persist the provider-owned array directly", () => {
    const embedding = buildEmbeddingVector();
    const validated = validateEmbeddingVectorForStorage(embedding);

    expect(validated).toEqual(embedding);
    expect(validated).not.toBe(embedding);
  });

  it("rejects non-array provider output", () => {
    expect(() => validateEmbeddingVectorForStorage({ embedding: buildEmbeddingVector() })).toThrow(
      "Embedding provider returned a non-array vector."
    );
  });

  it("rejects vectors with dimensions that do not match pgvector storage", () => {
    const embedding = buildEmbeddingVector().slice(1);

    expect(() => validateEmbeddingVectorForStorage(embedding)).toThrow(
      `Embedding vector dimension mismatch: expected ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}, received ${
        DATABASE_EMBEDDING_VECTOR_DIMENSIONS - 1
      }. A model or dimension change requires a database migration before persistence.`
    );
  });

  it("rejects non-finite numeric values", () => {
    const embedding = buildEmbeddingVector();
    embedding[7] = Number.NaN;

    expect(() => validateEmbeddingVectorForStorage(embedding)).toThrow(
      "Embedding provider returned a non-finite numeric value at index 7."
    );
  });
});
