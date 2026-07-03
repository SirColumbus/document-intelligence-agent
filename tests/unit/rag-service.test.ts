import {
  createEmbeddings,
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_REQUEST_TIMEOUT_MS,
  findRelevantDocumentChunks,
  findRelevantDocumentChunksForQueries,
  findRelevantProjectDocumentChunks,
  findRelevantProjectDocumentChunksForQueries,
  indexDocumentChunks,
  type RagTransactionClient
} from "@/lib/services/rag-service";
import { DATABASE_EMBEDDING_VECTOR_DIMENSIONS } from "@/lib/env";
import { getPrisma } from "@/lib/server/prisma";
import { logServerInfo } from "@/lib/server/logger";

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

const originalVoyageApiKey = process.env.VOYAGE_API_KEY;
const originalEmbeddingProvider = process.env.EMBEDDING_PROVIDER;
const originalVoyageEmbeddingModel = process.env.VOYAGE_EMBEDDING_MODEL;
const originalVoyageEmbeddingDimensions = process.env.VOYAGE_EMBEDDING_DIMENSIONS;
const originalJinaApiKey = process.env.JINA_API_KEY;
const originalJinaEmbeddingEndpoint = process.env.JINA_EMBEDDING_ENDPOINT;
const originalJinaEmbeddingModel = process.env.JINA_EMBEDDING_MODEL;
const originalJinaEmbeddingDimensions = process.env.JINA_EMBEDDING_DIMENSIONS;
const fetchMock = jest.fn();
const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;

function buildEmbeddingVector(value = 0.1): number[] {
  return Array.from({ length: DATABASE_EMBEDDING_VECTOR_DIMENSIONS }, () => value);
}

type EmbeddingRequestBody = {
  model: string;
  input: string[];
  input_type?: "document" | "query";
  output_dimension?: number;
  output_dtype?: "float";
  task?: "retrieval.passage" | "retrieval.query";
  dimensions?: number;
  embedding_type?: "float";
  normalized?: boolean;
  truncate?: boolean;
};

function isEmbeddingRequestBody(value: unknown): value is EmbeddingRequestBody {
  return (
    typeof value === "object" &&
    value !== null &&
    "model" in value &&
    "input" in value &&
    "input_type" in value &&
    typeof value.model === "string" &&
    Array.isArray(value.input) &&
    value.input.every((input) => typeof input === "string") &&
    (
      (
        "input_type" in value &&
        "output_dimension" in value &&
        "output_dtype" in value &&
        (value.input_type === "document" || value.input_type === "query") &&
        typeof value.output_dimension === "number" &&
        value.output_dtype === "float"
      ) ||
      (
        "task" in value &&
        "dimensions" in value &&
        "embedding_type" in value &&
        (value.task === "retrieval.passage" || value.task === "retrieval.query") &&
        typeof value.dimensions === "number" &&
        value.embedding_type === "float"
      )
    )
  );
}

function parseEmbeddingRequestBody(init?: RequestInit): EmbeddingRequestBody {
  if (typeof init?.body !== "string") {
    throw new Error("Expected embedding request body to be a JSON string.");
  }

  const parsed: unknown = JSON.parse(init.body);
  if (!isEmbeddingRequestBody(parsed)) {
    throw new Error("Expected a valid embedding request body.");
  }

  return parsed;
}

function getEmbeddingRequestBody(callIndex: number): EmbeddingRequestBody {
  return parseEmbeddingRequestBody(fetchMock.mock.calls[callIndex]?.[1] as RequestInit | undefined);
}

function mockSuccessfulEmbeddingResponses(): void {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    const body = parseEmbeddingRequestBody(init);

    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: body.input.map((_, index) => ({
          index,
          embedding: buildEmbeddingVector(0.1 + index / 1_000)
        }))
      })
    };
  });
}

beforeEach(() => {
  process.env.EMBEDDING_PROVIDER = "voyage";
  process.env.VOYAGE_API_KEY = "voyage-key";
  process.env.VOYAGE_EMBEDDING_MODEL = "voyage-4-lite";
  process.env.VOYAGE_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);
  delete process.env.JINA_API_KEY;
  delete process.env.JINA_EMBEDDING_ENDPOINT;
  delete process.env.JINA_EMBEDDING_MODEL;
  delete process.env.JINA_EMBEDDING_DIMENSIONS;
  fetchMock.mockReset();
  Object.defineProperty(global, "fetch", {
    configurable: true,
    value: fetchMock,
    writable: true
  });
  getPrismaMock.mockReset();
  logServerInfoMock.mockReset();
});

afterEach(() => {
  if (originalEmbeddingProvider === undefined) {
    delete process.env.EMBEDDING_PROVIDER;
  } else {
    process.env.EMBEDDING_PROVIDER = originalEmbeddingProvider;
  }

  if (originalVoyageApiKey === undefined) {
    delete process.env.VOYAGE_API_KEY;
  } else {
    process.env.VOYAGE_API_KEY = originalVoyageApiKey;
  }

  if (originalVoyageEmbeddingModel === undefined) {
    delete process.env.VOYAGE_EMBEDDING_MODEL;
  } else {
    process.env.VOYAGE_EMBEDDING_MODEL = originalVoyageEmbeddingModel;
  }

  if (originalVoyageEmbeddingDimensions === undefined) {
    delete process.env.VOYAGE_EMBEDDING_DIMENSIONS;
  } else {
    process.env.VOYAGE_EMBEDDING_DIMENSIONS = originalVoyageEmbeddingDimensions;
  }

  if (originalJinaApiKey === undefined) {
    delete process.env.JINA_API_KEY;
  } else {
    process.env.JINA_API_KEY = originalJinaApiKey;
  }

  if (originalJinaEmbeddingEndpoint === undefined) {
    delete process.env.JINA_EMBEDDING_ENDPOINT;
  } else {
    process.env.JINA_EMBEDDING_ENDPOINT = originalJinaEmbeddingEndpoint;
  }

  if (originalJinaEmbeddingModel === undefined) {
    delete process.env.JINA_EMBEDDING_MODEL;
  } else {
    process.env.JINA_EMBEDDING_MODEL = originalJinaEmbeddingModel;
  }

  if (originalJinaEmbeddingDimensions === undefined) {
    delete process.env.JINA_EMBEDDING_DIMENSIONS;
  } else {
    process.env.JINA_EMBEDDING_DIMENSIONS = originalJinaEmbeddingDimensions;
  }
});

describe("RAG chunking and embeddings", () => {
  it("requests configured Voyage document embeddings and validates returned vectors", async () => {
    const embedding = buildEmbeddingVector();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          {
            index: 0,
            embedding
          }
        ]
      })
    });

    await expect(createEmbeddings(["contract renewal text"])).resolves.toEqual([embedding]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.voyageai.com/v1/embeddings",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer voyage-key",
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          model: "voyage-4-lite",
          input: ["contract renewal text"],
          input_type: "document",
          output_dimension: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
          output_dtype: "float"
        })
      })
    );
  });

  it("requests Voyage query embeddings when the caller marks input as a query", async () => {
    const embedding = buildEmbeddingVector();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          {
            index: 0,
            embedding
          }
        ]
      })
    });

    await expect(createEmbeddings(["What is the renewal notice period?"], "query")).resolves.toEqual([embedding]);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({
          model: "voyage-4-lite",
          input: ["What is the renewal notice period?"],
          input_type: "query",
          output_dimension: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
          output_dtype: "float"
        })
      })
    );
  });

  it("requests Jina AI embeddings when provider B is selected", async () => {
    process.env.EMBEDDING_PROVIDER = "jina";
    process.env.JINA_API_KEY = "jina-key";
    process.env.JINA_EMBEDDING_ENDPOINT = "https://api.jina.ai/v1/embeddings";
    process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
    process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);
    const embedding = buildEmbeddingVector();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            index: 0,
            embedding
          }
        ]
      })
    });

    await expect(createEmbeddings(["Jina embedding text"], "document")).resolves.toEqual([embedding]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.jina.ai/v1/embeddings",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer jina-key",
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          model: "jina-embeddings-v3",
          input: ["Jina embedding text"],
          task: "retrieval.passage",
          dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
          embedding_type: "float",
          normalized: true,
          truncate: false
        })
      })
    );
  });

  it("uses Jina query retrieval task when provider B embeds search queries", async () => {
    process.env.EMBEDDING_PROVIDER = "jina";
    process.env.JINA_API_KEY = "jina-key";
    process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
    process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);
    const embedding = buildEmbeddingVector();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            index: 0,
            embedding
          }
        ]
      })
    });

    await expect(createEmbeddings(["What is the governing law?"], "query")).resolves.toEqual([embedding]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.jina.ai/v1/embeddings",
      expect.objectContaining({
        body: JSON.stringify({
          model: "jina-embeddings-v3",
          input: ["What is the governing law?"],
          task: "retrieval.query",
          dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
          embedding_type: "float",
          normalized: true,
          truncate: false
        })
      })
    );
  });

  it("batches embedding requests at the provider-safe item cap", async () => {
    mockSuccessfulEmbeddingResponses();
    const texts = Array.from({ length: EMBEDDING_BATCH_SIZE + 1 }, (_, index) => `contract renewal text ${index + 1}`);

    await expect(createEmbeddings(texts)).resolves.toHaveLength(EMBEDDING_BATCH_SIZE + 1);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getEmbeddingRequestBody(0).input).toHaveLength(EMBEDDING_BATCH_SIZE);
    expect(getEmbeddingRequestBody(1).input).toHaveLength(1);
  });

  it("splits embedding requests before the conservative model token budget", async () => {
    process.env.VOYAGE_EMBEDDING_MODEL = "voyage-law-2";
    mockSuccessfulEmbeddingResponses();
    const texts = Array.from({ length: 100 }, (_, index) => `${index + 1} ${"x".repeat(1_400)}`);

    await expect(createEmbeddings(texts)).resolves.toHaveLength(100);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getEmbeddingRequestBody(0).input.length).toBeLessThan(100);
    expect(getEmbeddingRequestBody(0).input.length).toBeLessThanOrEqual(EMBEDDING_BATCH_SIZE);
    expect(getEmbeddingRequestBody(1).input.length).toBeGreaterThan(0);
  });

  it("rejects malformed Voyage embedding result indexes", async () => {
    const embedding = buildEmbeddingVector();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            index: 0,
            embedding
          },
          {
            index: 0,
            embedding
          }
        ]
      })
    });

    await expect(createEmbeddings(["chunk 1", "chunk 2"])).rejects.toThrow("Embedding generation returned invalid results.");
  });

  it("splits oversized embedding requests when the provider rejects the payload size", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = parseEmbeddingRequestBody(init);

      if (body.input.length > 48) {
        return {
          ok: false,
          status: 413,
          headers: new Headers()
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: body.input.map((_, index) => ({
            index,
            embedding: buildEmbeddingVector(0.1 + index / 1_000)
          }))
        })
      };
    });
    const texts = Array.from({ length: 96 }, (_, index) => `chunk ${index + 1}`);

    await expect(createEmbeddings(texts)).resolves.toHaveLength(96);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getEmbeddingRequestBody(0).input).toHaveLength(96);
    expect(getEmbeddingRequestBody(1).input).toHaveLength(48);
    expect(getEmbeddingRequestBody(2).input).toHaveLength(48);
    expect(logServerInfoMock).toHaveBeenCalledWith(
      "Embedding provider rejected a large batch; retrying with smaller batches.",
      expect.objectContaining({
        provider: "voyage",
        status: 413,
        batchSize: 96,
        fallbackBatchSize: 48
      })
    );
  });

  it("retries rate-limited embedding batches without fragmenting the request", async () => {
    jest.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers()
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = parseEmbeddingRequestBody(init);

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: body.input.map((_, index) => ({
              index,
              embedding: buildEmbeddingVector(0.1 + index / 1_000)
            }))
          })
        };
      });
    const texts = Array.from({ length: 96 }, (_, index) => `chunk ${index + 1}`);

    try {
      const resultPromise = createEmbeddings(texts);
      await jest.advanceTimersByTimeAsync(5_000);

      await expect(resultPromise).resolves.toHaveLength(96);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(getEmbeddingRequestBody(0).input).toHaveLength(96);
      expect(getEmbeddingRequestBody(1).input).toHaveLength(96);
      expect(logServerInfoMock).toHaveBeenCalledWith(
        "Embedding provider rate-limited a batch; retrying after delay.",
        expect.objectContaining({
          provider: "voyage",
          status: 429,
          batchSize: 96,
          retryAfterMs: 5_000
        })
      );
      expect(logServerInfoMock).not.toHaveBeenCalledWith(
        "Embedding provider rejected a large batch; retrying with smaller batches.",
        expect.any(Object)
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("shares provider retry-after cooldown across concurrent embedding requests", async () => {
    jest.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "1" })
      })
      .mockImplementation(async (_url: string, init?: RequestInit) => {
        const body = parseEmbeddingRequestBody(init);

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: body.input.map((_, index) => ({
              index,
              embedding: buildEmbeddingVector(0.1 + index / 1_000)
            }))
          })
        };
      });

    try {
      const firstResultPromise = createEmbeddings(["first chunk"]);
      const secondResultPromise = createEmbeddings(["second chunk"]);

      await Promise.resolve();
      await Promise.resolve();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(999);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(1);

      const [firstResult, secondResult] = await Promise.all([firstResultPromise, secondResultPromise]);
      expect(firstResult).toHaveLength(1);
      expect(secondResult).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it("fails rate-limited embedding batches after the retry budget without splitting", async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(async () => {
      return {
        ok: false,
        status: 429,
        headers: new Headers()
      };
    });
    const texts = Array.from({ length: 96 }, (_, index) => `chunk ${index + 1}`);

    try {
      const resultExpectation = expect(createEmbeddings(texts))
        .rejects
        .toThrow("Embedding generation failed. Please retry document processing.");
      await jest.advanceTimersByTimeAsync(5_000);
      await jest.advanceTimersByTimeAsync(10_000);
      await jest.advanceTimersByTimeAsync(20_000);

      await resultExpectation;
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(getEmbeddingRequestBody(0).input).toHaveLength(96);
      expect(getEmbeddingRequestBody(1).input).toHaveLength(96);
      expect(getEmbeddingRequestBody(2).input).toHaveLength(96);
      expect(getEmbeddingRequestBody(3).input).toHaveLength(96);
      expect(logServerInfoMock).not.toHaveBeenCalledWith(
        "Embedding provider repeatedly rate-limited a batch; retrying with smaller batches.",
        expect.any(Object)
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("honors provider retry-after for large rate-limited embedding batches", async () => {
    jest.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "1" })
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = parseEmbeddingRequestBody(init);

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: body.input.map((_, index) => ({
              index,
              embedding: buildEmbeddingVector(0.1 + index / 1_000)
            }))
          })
        };
      });
    const texts = Array.from({ length: 96 }, (_, index) => `chunk ${index + 1}`);

    try {
      const resultPromise = createEmbeddings(texts);
      await jest.advanceTimersByTimeAsync(1_000);

      await expect(resultPromise).resolves.toHaveLength(96);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(getEmbeddingRequestBody(0).input).toHaveLength(96);
      expect(getEmbeddingRequestBody(1).input).toHaveLength(96);
      expect(logServerInfoMock).toHaveBeenCalledWith(
        "Embedding provider rate-limited a batch; retrying after delay.",
        expect.objectContaining({
          provider: "voyage",
          status: 429,
          batchSize: 96,
          retryAfterMs: 1_000
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not split provider validation failures that are unlikely to be batch-size recoverable", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422
    });

    await expect(createEmbeddings(["chunk 1", "chunk 2"])).rejects.toThrow(
      "Embedding generation failed. Please retry document processing."
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries Voyage embeddings when the provider rate-limits a batch", async () => {
    jest.useFakeTimers();
    const embedding = buildEmbeddingVector();
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "1" })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              index: 0,
              embedding
            }
          ]
        })
      });

    try {
      const resultPromise = createEmbeddings(["contract renewal text"]);
      await jest.advanceTimersByTimeAsync(1_000);

      await expect(resultPromise).resolves.toEqual([embedding]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("times out a stalled Voyage embedding request", async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => (
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortError = new Error("aborted");
          abortError.name = "AbortError";
          reject(abortError);
        });
      })
    ));

    try {
      const resultPromise = expect(createEmbeddings(["contract renewal text"]))
        .rejects
        .toThrow("Embedding generation timed out. Please retry document processing.");
      await jest.advanceTimersByTimeAsync(EMBEDDING_REQUEST_TIMEOUT_MS);

      await resultPromise;
      expect(fetchMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          signal: expect.any(AbortSignal)
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("blocks document chunk indexing when production storage is still vector(1536)", async () => {
    const queryRawMock = jest.fn().mockResolvedValue([
      {
        embeddingColumnType: "vector(1536)",
        hasEmbeddingVectorColumn: false
      }
    ]);
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      indexDocumentChunks({
        documentId: "doc_123"
      })
    ).rejects.toThrow("expected DocumentChunk.embedding to be vector(1024), found vector(1536)");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("embeds saved chunks without replacing the plain chunk rows", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          totalChunkCount: 2,
          unembeddedChunkCount: 2
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_1",
          content: "chunk 1"
        },
        {
          id: "chunk_2",
          content: "chunk 2"
        }
      ])
      .mockResolvedValueOnce([
        {
          totalChunkCount: 2,
          unembeddedChunkCount: 0
        }
      ]);
    const executeRawMock = jest.fn().mockResolvedValue(2);
    const transactionMock = jest.fn(async (callback: (tx: RagTransactionClient) => Promise<number>) =>
      callback({
        $executeRaw: executeRawMock
      } as unknown as RagTransactionClient)
    );
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          {
            index: 0,
            embedding: buildEmbeddingVector(0.1)
          },
          {
            index: 1,
            embedding: buildEmbeddingVector(0.2)
          }
        ]
      })
    });
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      $transaction: transactionMock
    } as unknown as ReturnType<typeof getPrisma>);

    const onBatchIndexed = jest.fn().mockResolvedValue(undefined);

    await expect(indexDocumentChunks({ documentId: "doc_123", onBatchIndexed })).resolves.toEqual({
      provider: "voyage",
      indexedChunkCount: 2,
      newlyIndexedChunkCount: 2,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: 2,
      sliceChunkCount: 2
    });

    expect(queryRawMock).toHaveBeenCalledTimes(4);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: JSON.stringify({
          model: "voyage-4-lite",
          input: ["chunk 1", "chunk 2"],
          input_type: "document",
          output_dimension: DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
          output_dtype: "float"
        })
      })
    );
    expect(executeRawMock).toHaveBeenCalledTimes(1);
    expect(onBatchIndexed).toHaveBeenCalledWith({
      provider: "voyage",
      batchIndexedCount: 2,
      indexedChunkCount: 2,
      newlyIndexedChunkCount: 2,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: 2
    });
  });

  it("embeds 129 saved chunks in two provider requests and heartbeats after each persisted batch", async () => {
    const chunks = Array.from({ length: EMBEDDING_BATCH_SIZE + 1 }, (_, index) => ({
      id: `chunk_${index + 1}`,
      content: `chunk ${index + 1}`
    }));
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          totalChunkCount: EMBEDDING_BATCH_SIZE + 1,
          unembeddedChunkCount: EMBEDDING_BATCH_SIZE + 1
        }
      ])
      .mockResolvedValueOnce(chunks)
      .mockResolvedValueOnce([
        {
          totalChunkCount: EMBEDDING_BATCH_SIZE + 1,
          unembeddedChunkCount: 0
        }
      ]);
    const executeRawMock = jest
      .fn()
      .mockResolvedValueOnce(EMBEDDING_BATCH_SIZE)
      .mockResolvedValueOnce(1);
    const transactionMock = jest.fn(async (callback: (tx: RagTransactionClient) => Promise<number>) =>
      callback({
        $executeRaw: executeRawMock
      } as unknown as RagTransactionClient)
    );
    mockSuccessfulEmbeddingResponses();
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      $transaction: transactionMock
    } as unknown as ReturnType<typeof getPrisma>);

    const onBatchIndexed = jest.fn().mockResolvedValue(undefined);

    await expect(indexDocumentChunks({ documentId: "doc_123", onBatchIndexed })).resolves.toEqual({
      provider: "voyage",
      indexedChunkCount: EMBEDDING_BATCH_SIZE + 1,
      newlyIndexedChunkCount: EMBEDDING_BATCH_SIZE + 1,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: EMBEDDING_BATCH_SIZE + 1,
      sliceChunkCount: EMBEDDING_BATCH_SIZE + 1
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getEmbeddingRequestBody(0).input).toHaveLength(EMBEDDING_BATCH_SIZE);
    expect(getEmbeddingRequestBody(1).input).toHaveLength(1);
    expect(transactionMock).toHaveBeenCalledTimes(2);
    expect(executeRawMock).toHaveBeenCalledTimes(2);
    expect(onBatchIndexed).toHaveBeenNthCalledWith(1, {
      provider: "voyage",
      batchIndexedCount: EMBEDDING_BATCH_SIZE,
      indexedChunkCount: EMBEDDING_BATCH_SIZE,
      newlyIndexedChunkCount: EMBEDDING_BATCH_SIZE,
      remainingUnembeddedChunkCount: 1,
      totalChunkCount: EMBEDDING_BATCH_SIZE + 1
    });
    expect(onBatchIndexed).toHaveBeenNthCalledWith(2, {
      provider: "voyage",
      batchIndexedCount: 1,
      indexedChunkCount: EMBEDDING_BATCH_SIZE + 1,
      newlyIndexedChunkCount: EMBEDDING_BATCH_SIZE + 1,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: EMBEDDING_BATCH_SIZE + 1
    });
  });

  it("persists and heartbeats each payload-size fallback embedding sub-batch independently", async () => {
    const chunks = Array.from({ length: 96 }, (_, index) => ({
      id: `chunk_${index + 1}`,
      content: `chunk ${index + 1}`
    }));
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          totalChunkCount: 96,
          unembeddedChunkCount: 96
        }
      ])
      .mockResolvedValueOnce(chunks)
      .mockResolvedValueOnce([
        {
          totalChunkCount: 96,
          unembeddedChunkCount: 0
        }
      ]);
    const executeRawMock = jest
      .fn()
      .mockResolvedValueOnce(48)
      .mockResolvedValueOnce(48);
    const transactionMock = jest.fn(async (callback: (tx: RagTransactionClient) => Promise<number>) =>
      callback({
        $executeRaw: executeRawMock
      } as unknown as RagTransactionClient)
    );
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = parseEmbeddingRequestBody(init);

      if (body.input.length > 48) {
        return {
          ok: false,
          status: 413,
          headers: new Headers()
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: body.input.map((_, index) => ({
            index,
            embedding: buildEmbeddingVector(0.1 + index / 1_000)
          }))
        })
      };
    });
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      $transaction: transactionMock
    } as unknown as ReturnType<typeof getPrisma>);
    const onBatchIndexed = jest.fn().mockResolvedValue(undefined);

    await expect(indexDocumentChunks({ documentId: "doc_123", onBatchIndexed })).resolves.toEqual({
      provider: "voyage",
      indexedChunkCount: 96,
      newlyIndexedChunkCount: 96,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: 96,
      sliceChunkCount: 96
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(transactionMock).toHaveBeenCalledTimes(2);
    expect(executeRawMock).toHaveBeenCalledTimes(2);
    expect(onBatchIndexed).toHaveBeenNthCalledWith(1, {
      provider: "voyage",
      batchIndexedCount: 48,
      indexedChunkCount: 48,
      newlyIndexedChunkCount: 48,
      remainingUnembeddedChunkCount: 48,
      totalChunkCount: 96
    });
    expect(onBatchIndexed).toHaveBeenNthCalledWith(2, {
      provider: "voyage",
      batchIndexedCount: 48,
      indexedChunkCount: 96,
      newlyIndexedChunkCount: 96,
      remainingUnembeddedChunkCount: 0,
      totalChunkCount: 96
    });
  });

  it("batches checklist query embeddings while preserving per-query chunk results", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_governing_law",
          documentId: "doc_123",
          content: "This Agreement is governed by New York law.",
          pageNumber: 2,
          section: "Governing Law",
          position: 2,
          similarity: "0.91"
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_change_control",
          documentId: "doc_123",
          content: "A Change of Control occurs above thirty-five percent.",
          pageNumber: 3,
          section: "Change of Control",
          position: 3,
          similarity: 0.88
        }
      ]);
    mockSuccessfulEmbeddingResponses();
    const findFirstMock = jest.fn().mockResolvedValue({
      metrics: {
        provider: "voyage"
      }
    });
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      documentProcessingStage: {
        findFirst: findFirstMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantDocumentChunksForQueries({
        userId: "user_123",
        documentId: "doc_123",
        queries: [
          {
            query: "governing law",
            limit: 6,
            minSimilarity: 0
          },
          {
            query: "change control",
            limit: 6,
            minSimilarity: 0
          }
        ]
      })
    ).resolves.toEqual([
      [
        expect.objectContaining({
          id: "chunk_governing_law",
          similarity: 0.91
        })
      ],
      [
        expect.objectContaining({
          id: "chunk_change_control",
          similarity: 0.88
        })
      ]
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(findFirstMock).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        documentId: "doc_123",
        stage: "EMBEDDING_INDEXING",
        status: "COMPLETED"
      })
    }));
    expect(getEmbeddingRequestBody(0)).toMatchObject({
      input: ["governing law", "change control"],
      input_type: "query"
    });
    expect(queryRawMock).toHaveBeenCalledTimes(5);
  });

  it("bounds concurrent vector searches for batched checklist queries", async () => {
    const searchRows = Array.from({ length: 5 }, (_, index) => ({
      id: `chunk_${index + 1}`,
      documentId: "doc_123",
      content: `Chunk ${index + 1}`,
      pageNumber: index + 1,
      section: `Section ${index + 1}`,
      position: index + 1,
      similarity: 0.9 - index / 100
    }));
    let queryRawCallCount = 0;
    let searchCallCount = 0;
    let activeSearchCount = 0;
    let maxActiveSearchCount = 0;
    const queryRawMock = jest.fn(async () => {
      queryRawCallCount += 1;

      if (queryRawCallCount === 1) {
        return [
          {
            embeddingColumnType: "vector(1024)",
            hasEmbeddingVectorColumn: false
          }
        ];
      }

      if (queryRawCallCount === 2) {
        return [
          {
            hasSearchFunction: true,
            hasHnswIndex: true
          }
        ];
      }

      if (queryRawCallCount === 3) {
        return [
          {
            unembeddedChunkCount: 0
          }
        ];
      }

      const currentSearchIndex = searchCallCount;
      searchCallCount += 1;
      activeSearchCount += 1;
      maxActiveSearchCount = Math.max(maxActiveSearchCount, activeSearchCount);
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      activeSearchCount -= 1;

      return [searchRows[currentSearchIndex]];
    });
    mockSuccessfulEmbeddingResponses();
    const findFirstMock = jest.fn().mockResolvedValue({
      metrics: {
        provider: "voyage"
      }
    });
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      documentProcessingStage: {
        findFirst: findFirstMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantDocumentChunksForQueries({
        userId: "user_123",
        documentId: "doc_123",
        searchConcurrencyLimit: 2,
        queries: searchRows.map((_, index) => ({
          query: `query ${index + 1}`,
          limit: 6,
          minSimilarity: 0
        }))
      })
    ).resolves.toEqual(
      searchRows.map((row) => [
        expect.objectContaining({
          id: row.id,
          similarity: row.similarity
        })
      ])
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryRawMock).toHaveBeenCalledTimes(8);
    expect(findFirstMock).toHaveBeenCalledTimes(1);
    expect(maxActiveSearchCount).toBeLessThanOrEqual(2);
    expect(maxActiveSearchCount).toBeGreaterThan(1);
  });

  it("blocks Q&A before query embeddings when active provider does not match the document index provider", async () => {
    process.env.EMBEDDING_PROVIDER = "jina";
    process.env.JINA_API_KEY = "jina-key";
    process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
    process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ]);
    const findFirstMock = jest.fn().mockResolvedValue({
      metrics: {
        provider: "voyage"
      }
    });
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      documentProcessingStage: {
        findFirst: findFirstMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantDocumentChunks({
        userId: "user_123",
        documentId: "doc_123",
        query: "What is the renewal notice period?"
      })
    ).rejects.toThrow("this document was indexed with voyage embeddings, but the active embedding provider is jina");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(findFirstMock).toHaveBeenCalledTimes(1);
  });

  it("blocks Q&A before query embeddings when this document has unindexed chunks", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 2
        }
      ]);
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantDocumentChunks({
        userId: "user_123",
        documentId: "doc_123",
        query: "What is the renewal notice period?"
      })
    ).rejects.toThrow("Document Q&A is temporarily unavailable while 2 document chunks are indexed for retrieval.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prevents project A retrieval from returning chunks from project B", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasProjectSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_project_a",
          projectId: "project_a",
          projectDocumentId: "membership_a",
          documentId: "doc_a",
          content: "Project A permitted chunk.",
          pageNumber: 1,
          section: "Allowed",
          position: 1,
          similarity: 0.92
        },
        {
          id: "chunk_project_b",
          projectId: "project_b",
          projectDocumentId: "membership_b",
          documentId: "doc_b",
          content: "Project B secret chunk.",
          pageNumber: 2,
          section: "Blocked",
          position: 1,
          similarity: 0.99
        }
      ]);
    const projectFindFirstMock = jest.fn().mockResolvedValue({ id: "project_a" });
    const projectDocumentFindManyMock = jest.fn().mockResolvedValue([
      {
        id: "membership_a",
        documentId: "doc_a"
      }
    ]);
    const stageFindFirstMock = jest.fn().mockResolvedValue({
      metrics: {
        provider: "voyage"
      }
    });
    mockSuccessfulEmbeddingResponses();
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      project: {
        findFirst: projectFindFirstMock
      },
      projectDocument: {
        findMany: projectDocumentFindManyMock
      },
      documentProcessingStage: {
        findFirst: stageFindFirstMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunks({
        userId: "user_a",
        projectId: "project_a",
        query: "renewal"
      })
    ).resolves.toEqual([
      expect.objectContaining({
        id: "chunk_project_a",
        projectId: "project_a",
        projectDocumentId: "membership_a",
        documentId: "doc_a"
      })
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryRawMock).toHaveBeenCalledTimes(4);
    expect(projectFindFirstMock).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: "project_a",
        userId: "user_a",
        archivedAt: null
      }
    }));
  });

  it("filters cross-project retrieval rows independently for every query", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasProjectSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_allowed_renewal",
          projectId: "project_a",
          projectDocumentId: "membership_a",
          documentId: "doc_a",
          content: "Allowed renewal clause.",
          pageNumber: 3,
          section: "Renewal",
          position: 4,
          similarity: 0.91
        },
        {
          id: "chunk_wrong_project_renewal",
          projectId: "project_b",
          projectDocumentId: "membership_b",
          documentId: "doc_b",
          content: "Blocked renewal clause.",
          pageNumber: 7,
          section: "Renewal",
          position: 2,
          similarity: 0.99
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_wrong_membership_liability",
          projectId: "project_a",
          projectDocumentId: "membership_b",
          documentId: "doc_b",
          content: "Blocked liability clause.",
          pageNumber: 8,
          section: "Liability",
          position: 1,
          similarity: 0.98
        },
        {
          id: "chunk_allowed_liability",
          projectId: "project_a",
          projectDocumentId: "membership_a",
          documentId: "doc_a",
          content: "Allowed liability clause.",
          pageNumber: 9,
          section: "Liability",
          position: 6,
          similarity: 0.9
        }
      ]);
    mockSuccessfulEmbeddingResponses();
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: "project_a" })
      },
      projectDocument: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "membership_a",
            documentId: "doc_a"
          },
          {
            id: "membership_c",
            documentId: "doc_c"
          }
        ])
      },
      documentProcessingStage: {
        findFirst: jest.fn().mockResolvedValue({
          metrics: {
            provider: "voyage"
          }
        })
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunksForQueries({
        userId: "user_a",
        projectId: "project_a",
        queries: [
          {
            query: "renewal"
          },
          {
            query: "liability"
          }
        ],
        searchConcurrencyLimit: 1
      })
    ).resolves.toEqual([
      [
        expect.objectContaining({
          id: "chunk_allowed_renewal",
          projectDocumentId: "membership_a",
          documentId: "doc_a"
        })
      ],
      [
        expect.objectContaining({
          id: "chunk_allowed_liability",
          projectDocumentId: "membership_a",
          documentId: "doc_a"
        })
      ]
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryRawMock).toHaveBeenCalledTimes(6);
  });

  it("prevents user A project retrieval from returning chunks from user B", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasProjectSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_user_b",
          projectId: "project_a",
          projectDocumentId: "membership_user_b",
          documentId: "doc_user_b",
          content: "User B private chunk.",
          pageNumber: 1,
          section: "Blocked",
          position: 1,
          similarity: 0.96
        }
      ]);
    mockSuccessfulEmbeddingResponses();
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: "project_a" })
      },
      projectDocument: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "membership_user_a",
            documentId: "doc_user_a"
          }
        ])
      },
      documentProcessingStage: {
        findFirst: jest.fn().mockResolvedValue({
          metrics: {
            provider: "voyage"
          }
        })
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunks({
        userId: "user_a",
        projectId: "project_a",
        query: "pricing"
      })
    ).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("excludes rows for documents removed from the current project retrieval scope", async () => {
    const queryRawMock = jest
      .fn()
      .mockResolvedValueOnce([
        {
          embeddingColumnType: "vector(1024)",
          hasEmbeddingVectorColumn: false
        }
      ])
      .mockResolvedValueOnce([
        {
          hasProjectSearchFunction: true,
          hasHnswIndex: true
        }
      ])
      .mockResolvedValueOnce([
        {
          unembeddedChunkCount: 0
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "chunk_remaining",
          projectId: "project_a",
          projectDocumentId: "membership_remaining",
          documentId: "doc_remaining",
          content: "Current project source chunk.",
          pageNumber: 1,
          section: "Allowed",
          position: 1,
          similarity: 0.93
        },
        {
          id: "chunk_removed",
          projectId: "project_a",
          projectDocumentId: "membership_removed",
          documentId: "doc_removed",
          content: "Removed project source chunk.",
          pageNumber: 2,
          section: "Removed",
          position: 1,
          similarity: 0.99
        }
      ]);
    const projectDocumentFindManyMock = jest.fn().mockResolvedValue([
      {
        id: "membership_remaining",
        documentId: "doc_remaining"
      }
    ]);
    mockSuccessfulEmbeddingResponses();
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: "project_a" })
      },
      projectDocument: {
        findMany: projectDocumentFindManyMock
      },
      documentProcessingStage: {
        findFirst: jest.fn().mockResolvedValue({
          metrics: {
            provider: "voyage"
          }
        })
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunks({
        userId: "user_a",
        projectId: "project_a",
        query: "current source"
      })
    ).resolves.toEqual([
      expect.objectContaining({
        id: "chunk_remaining",
        projectDocumentId: "membership_remaining",
        documentId: "doc_remaining"
      })
    ]);

    expect(projectDocumentFindManyMock).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: "user_a",
        projectId: "project_a",
        project: {
          userId: "user_a",
          archivedAt: null
        },
        document: {
          userId: "user_a",
          archivedAt: null
        }
      })
    }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks retrieval from an owned document that is not attached to the project", async () => {
    const queryRawMock = jest.fn();
    const projectDocumentFindFirstMock = jest.fn().mockResolvedValue(null);
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: "project_a" })
      },
      projectDocument: {
        findFirst: projectDocumentFindFirstMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunks({
        userId: "user_a",
        projectId: "project_a",
        documentId: "doc_owned_unattached",
        query: "termination"
      })
    ).rejects.toThrow("Project document membership was not found.");

    expect(projectDocumentFindFirstMock).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: "user_a",
        projectId: "project_a",
        documentId: "doc_owned_unattached"
      })
    }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(queryRawMock).not.toHaveBeenCalled();
  });

  it("fails retrieval with forged project ids or document ids", async () => {
    getPrismaMock.mockReturnValueOnce({
      project: {
        findFirst: jest.fn().mockResolvedValue(null)
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunks({
        userId: "user_a",
        projectId: "project_forged",
        query: "liability"
      })
    ).rejects.toThrow("Project was not found.");

    getPrismaMock.mockReturnValueOnce({
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: "project_a" })
      },
      projectDocument: {
        findFirst: jest.fn().mockResolvedValue(null)
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunks({
        userId: "user_a",
        projectId: "project_a",
        documentId: "doc_forged",
        query: "liability"
      })
    ).rejects.toThrow("Project document membership was not found.");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns empty results cleanly for an empty owned project", async () => {
    const queryRawMock = jest.fn();
    getPrismaMock.mockReturnValue({
      $queryRaw: queryRawMock,
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: "project_empty" })
      },
      projectDocument: {
        findMany: jest.fn().mockResolvedValue([])
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      findRelevantProjectDocumentChunksForQueries({
        userId: "user_a",
        projectId: "project_empty",
        queries: [
          {
            query: "renewal"
          },
          {
            query: "liability"
          }
        ]
      })
    ).resolves.toEqual([[], []]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(queryRawMock).not.toHaveBeenCalled();
  });
});
