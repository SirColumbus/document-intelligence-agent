import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { DATABASE_EMBEDDING_VECTOR_DIMENSIONS, type EmbeddingProviderId } from "@/lib/env";
import { createEmbeddings } from "@/lib/services/embedding-provider-service";

type Probe = {
  id: string;
  document: string;
  query: string;
};

type ProviderBakeoffSuccess = {
  provider: EmbeddingProviderId;
  status: "ok";
  durationMs: number;
  documentVectorCount: number;
  queryVectorCount: number;
  dimensions: number;
  vectorChecksum: string;
  meanDiagonalSimilarity: number;
  meanOffDiagonalSimilarity: number;
  retrievalSeparation: number;
  topMatchAccuracy: number;
};

type ProviderBakeoffFailure = {
  provider: EmbeddingProviderId;
  status: "failed";
  durationMs: number;
  error: string;
};

type ProviderBakeoffResult = ProviderBakeoffSuccess | ProviderBakeoffFailure;

const providers: EmbeddingProviderId[] = ["voyage", "jina"];

const probes: Probe[] = [
  {
    id: "governing-law",
    document: "This agreement is governed by the laws of the State of New York, without regard to conflict of law rules.",
    query: "Which governing law applies to the agreement?"
  },
  {
    id: "change-control",
    document: "A change of control occurs when more than thirty-five percent of the voting interests are transferred.",
    query: "What ownership transfer threshold triggers a change of control?"
  },
  {
    id: "assignment",
    document: "Neither party may assign this agreement without the other party's prior written consent, except to an affiliate.",
    query: "Does assignment require prior written consent?"
  }
];

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown embedding provider failure.";
}

function roundMetric(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function dotProduct(left: number[], right: number[]): number {
  return left.reduce((sum, value, index) => sum + value * (right[index] ?? 0), 0);
}

function magnitude(vector: number[]): number {
  return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

function cosineSimilarity(left: number[], right: number[]): number {
  const denominator = magnitude(left) * magnitude(right);
  if (denominator === 0) {
    return 0;
  }

  return dotProduct(left, right) / denominator;
}

function assertVectorDimensions(vectors: number[][]): void {
  for (const vector of vectors) {
    if (vector.length !== DATABASE_EMBEDDING_VECTOR_DIMENSIONS) {
      throw new Error(
        `Provider returned ${vector.length}-dimension vectors; expected ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}.`
      );
    }
  }
}

function checksumVectors(vectors: number[][]): string {
  const digest = createHash("sha256");
  for (const vector of vectors) {
    digest.update(vector.map((value) => value.toFixed(6)).join(","));
    digest.update("\n");
  }

  return digest.digest("hex").slice(0, 16);
}

function scoreRetrieval(documentVectors: number[][], queryVectors: number[][]): Omit<
  ProviderBakeoffSuccess,
  "provider" | "status" | "durationMs" | "documentVectorCount" | "queryVectorCount" | "dimensions" | "vectorChecksum"
> {
  const diagonalScores: number[] = [];
  const offDiagonalScores: number[] = [];
  let topMatchCount = 0;

  for (const [queryIndex, queryVector] of queryVectors.entries()) {
    const scores = documentVectors.map((documentVector, documentIndex) => ({
      documentIndex,
      similarity: cosineSimilarity(queryVector, documentVector)
    }));
    const expectedScore = scores.find((score) => score.documentIndex === queryIndex);
    if (expectedScore) {
      diagonalScores.push(expectedScore.similarity);
    }

    for (const score of scores) {
      if (score.documentIndex !== queryIndex) {
        offDiagonalScores.push(score.similarity);
      }
    }

    const topMatch = scores.reduce((best, score) => score.similarity > best.similarity ? score : best, scores[0]);
    if (topMatch?.documentIndex === queryIndex) {
      topMatchCount += 1;
    }
  }

  const meanDiagonalSimilarity = diagonalScores.reduce((sum, score) => sum + score, 0) / diagonalScores.length;
  const meanOffDiagonalSimilarity = offDiagonalScores.reduce((sum, score) => sum + score, 0) / offDiagonalScores.length;

  return {
    meanDiagonalSimilarity: roundMetric(meanDiagonalSimilarity),
    meanOffDiagonalSimilarity: roundMetric(meanOffDiagonalSimilarity),
    retrievalSeparation: roundMetric(meanDiagonalSimilarity - meanOffDiagonalSimilarity),
    topMatchAccuracy: roundMetric(topMatchCount / queryVectors.length)
  };
}

async function runProviderBakeoff(provider: EmbeddingProviderId): Promise<ProviderBakeoffResult> {
  const startedAt = performance.now();

  try {
    const documentVectors = await createEmbeddings(probes.map((probe) => probe.document), "document", provider);
    const queryVectors = await createEmbeddings(probes.map((probe) => probe.query), "query", provider);
    assertVectorDimensions([...documentVectors, ...queryVectors]);
    const durationMs = roundMetric(performance.now() - startedAt);

    return {
      provider,
      status: "ok",
      durationMs,
      documentVectorCount: documentVectors.length,
      queryVectorCount: queryVectors.length,
      dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
      vectorChecksum: checksumVectors([...documentVectors, ...queryVectors]),
      ...scoreRetrieval(documentVectors, queryVectors)
    };
  } catch (error) {
    return {
      provider,
      status: "failed",
      durationMs: roundMetric(performance.now() - startedAt),
      error: formatError(error)
    };
  }
}

async function main(): Promise<void> {
  const results = await Promise.all(providers.map((provider) => runProviderBakeoff(provider)));
  const successfulResults = results.filter((result): result is ProviderBakeoffSuccess => result.status === "ok");
  const winner = successfulResults.length > 0
    ? successfulResults.reduce((best, result) => result.retrievalSeparation > best.retrievalSeparation ? result : best, successfulResults[0])
    : null;

  console.log(JSON.stringify({
    status: results.every((result) => result.status === "ok") ? "passed" : "partial",
    expectedDimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
    probeCount: probes.length,
    winnerByRetrievalSeparation: winner?.provider ?? null,
    results
  }, null, 2));

  if (results.some((result) => result.status === "failed")) {
    process.exitCode = 1;
  }
}

main().catch(() => {
  console.error("Embedding bake-off failed before provider results could be summarized.");
  process.exitCode = 1;
});
