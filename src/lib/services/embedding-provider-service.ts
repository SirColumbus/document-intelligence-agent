import { Buffer } from "node:buffer";
import { AppError } from "@/lib/api-error";
import {
  DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
  requireEmbeddingProviderConfig,
  type EmbeddingProviderConfig,
  type EmbeddingProviderId
} from "@/lib/env";
import { validateEmbeddingVectorForStorage, type EmbeddingVector } from "@/lib/embeddings";
import { logServerError, logServerInfo } from "@/lib/server/logger";

export type EmbeddingInputType = "document" | "query";

type EmbeddingProviderItem = {
  index: number;
  embedding: unknown;
};

type EmbeddingProviderResponse = {
  data: EmbeddingProviderItem[];
};

type EmbeddingBatchPlan<TItem> = {
  items: TItem[];
};

type EmbeddingBatchResult<TItem> = {
  items: TItem[];
  embeddings: EmbeddingVector[];
};

type EmbeddingProviderRequestState = {
  requestQueue: Promise<void>;
  cooldownUntilMs: number;
};

export const EMBEDDING_BATCH_SIZE = 128;
export const EMBEDDING_REQUEST_TIMEOUT_MS = 30_000;

const VOYAGE_EMBEDDING_MAX_INPUTS = 1_000;
const CONTROLLED_ENDPOINT_MAX_INPUTS = EMBEDDING_BATCH_SIZE;
const VOYAGE_EMBEDDING_DEFAULT_TOKEN_LIMIT = 120_000;
const CONTROLLED_ENDPOINT_DEFAULT_TOKEN_LIMIT = 120_000;
const EMBEDDING_BATCH_TOKEN_BUDGET_RATIO = 0.9;
const EMBEDDING_RATE_LIMIT_RETRY_ATTEMPTS = 3;
const EMBEDDING_RATE_LIMIT_FALLBACK_BASE_DELAY_MS = 5_000;
const EMBEDDING_RATE_LIMIT_FALLBACK_MAX_DELAY_MS = 60_000;
const EMBEDDING_PROVIDER_BATCH_SPLIT_STATUSES = new Set([413]);
const EMBEDDING_PROMPT_BY_INPUT_TYPE = {
  document: "Represent the document for retrieval: ",
  query: "Represent the query for retrieving supporting documents: "
} as const satisfies Record<EmbeddingInputType, string>;
const VOYAGE_EMBEDDING_TOKEN_LIMIT_BY_MODEL = new Map<string, number>([
  ["voyage-4-lite", 1_000_000],
  ["voyage-3.5-lite", 1_000_000],
  ["voyage-4", 320_000],
  ["voyage-3.5", 320_000],
  ["voyage-2", 320_000],
  ["voyage-4-large", 120_000],
  ["voyage-3-large", 120_000],
  ["voyage-code-3", 120_000],
  ["voyage-finance-2", 120_000],
  ["voyage-law-2", 120_000]
]);

const providerRequestStates = new Map<EmbeddingProviderId, EmbeddingProviderRequestState>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isEmbeddingProviderItem(value: unknown): value is EmbeddingProviderItem {
  if (!isRecord(value)) {
    return false;
  }

  return typeof value.index === "number" && "embedding" in value;
}

function parseEmbeddingResponse(value: unknown): EmbeddingProviderResponse {
  if (!isRecord(value) || !Array.isArray(value.data) || !value.data.every(isEmbeddingProviderItem)) {
    throw new AppError("Embedding generation failed. Please retry document processing.", "PROCESSING_FAILED", 502);
  }

  return {
    data: value.data
  };
}

function getMaxInputsPerBatch(config: EmbeddingProviderConfig): number {
  if (config.provider === "voyage") {
    return Math.min(EMBEDDING_BATCH_SIZE, VOYAGE_EMBEDDING_MAX_INPUTS);
  }

  return CONTROLLED_ENDPOINT_MAX_INPUTS;
}

function getEmbeddingBatchTokenBudget(config: EmbeddingProviderConfig): number {
  const providerLimit = config.provider === "voyage"
    ? VOYAGE_EMBEDDING_TOKEN_LIMIT_BY_MODEL.get(config.model) ?? VOYAGE_EMBEDDING_DEFAULT_TOKEN_LIMIT
    : CONTROLLED_ENDPOINT_DEFAULT_TOKEN_LIMIT;
  return Math.floor(providerLimit * EMBEDDING_BATCH_TOKEN_BUDGET_RATIO);
}

function estimateEmbeddingTokenCount(text: string, inputType: EmbeddingInputType): number {
  return Buffer.byteLength(`${EMBEDDING_PROMPT_BY_INPUT_TYPE[inputType]}${text}`, "utf8");
}

function createEmbeddingBatchPlans<TItem>(
  items: TItem[],
  inputType: EmbeddingInputType,
  config: EmbeddingProviderConfig,
  getText: (item: TItem) => string
): EmbeddingBatchPlan<TItem>[] {
  const maxInputsPerBatch = getMaxInputsPerBatch(config);
  const maxTokensPerBatch = getEmbeddingBatchTokenBudget(config);
  const batches: EmbeddingBatchPlan<TItem>[] = [];
  let currentItems: TItem[] = [];
  let currentTokenCount = 0;

  for (const item of items) {
    const tokenCount = estimateEmbeddingTokenCount(getText(item), inputType);

    if (
      currentItems.length > 0 &&
      (currentItems.length >= maxInputsPerBatch || currentTokenCount + tokenCount > maxTokensPerBatch)
    ) {
      batches.push({ items: currentItems });
      currentItems = [];
      currentTokenCount = 0;
    }

    currentItems.push(item);
    currentTokenCount += tokenCount;
  }

  if (currentItems.length > 0) {
    batches.push({ items: currentItems });
  }

  return batches;
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) {
    return null;
  }

  const seconds = Number.parseInt(value, 10);
  if (Number.isFinite(seconds) && seconds > 0) {
    return seconds * 1_000;
  }

  const retryAt = Date.parse(value);
  if (Number.isFinite(retryAt)) {
    return Math.max(1_000, retryAt - Date.now());
  }

  return null;
}

function getRateLimitRetryDelayMs(retryAfterHeader: string | null, attempt: number): number {
  return parseRetryAfterMs(retryAfterHeader)
    ?? Math.min(
      EMBEDDING_RATE_LIMIT_FALLBACK_BASE_DELAY_MS * (2 ** attempt),
      EMBEDDING_RATE_LIMIT_FALLBACK_MAX_DELAY_MS
    );
}

function getResponseHeader(response: Response, name: string): string | null {
  return response.headers?.get(name) ?? null;
}

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getEmbeddingProviderRequestState(provider: EmbeddingProviderId): EmbeddingProviderRequestState {
  const existingState = providerRequestStates.get(provider);
  if (existingState) {
    return existingState;
  }

  const nextState: EmbeddingProviderRequestState = {
    requestQueue: Promise.resolve(),
    cooldownUntilMs: 0
  };
  providerRequestStates.set(provider, nextState);
  return nextState;
}

async function waitForEmbeddingProviderCooldown(state: EmbeddingProviderRequestState): Promise<void> {
  const waitMs = state.cooldownUntilMs - Date.now();
  if (waitMs > 0) {
    await wait(waitMs);
  }
}

function recordEmbeddingProviderRateLimitCooldown(
  state: EmbeddingProviderRequestState,
  response: Response,
  attempt: number,
  shouldRecordRateLimitCooldown: boolean
): void {
  if (response.status !== 429) {
    if (state.cooldownUntilMs <= Date.now()) {
      state.cooldownUntilMs = 0;
    }
    return;
  }

  if (!shouldRecordRateLimitCooldown) {
    if (state.cooldownUntilMs <= Date.now()) {
      state.cooldownUntilMs = 0;
    }
    return;
  }

  const retryAfterMs = getRateLimitRetryDelayMs(getResponseHeader(response, "retry-after"), attempt);
  state.cooldownUntilMs = Math.max(state.cooldownUntilMs, Date.now() + retryAfterMs);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function getJinaRetrievalTask(inputType: EmbeddingInputType): "retrieval.passage" | "retrieval.query" {
  return inputType === "query" ? "retrieval.query" : "retrieval.passage";
}

function buildBearerJsonHeaders(apiKey: string): HeadersInit {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
}

async function fetchEmbeddingResponse(
  config: EmbeddingProviderConfig,
  texts: string[],
  inputType: EmbeddingInputType
): Promise<Response> {
  const abortController = new AbortController();
  const timeoutId = setTimeout(() => {
    abortController.abort();
  }, EMBEDDING_REQUEST_TIMEOUT_MS);

  try {
    if (config.provider === "voyage") {
      return await fetch("https://api.voyageai.com/v1/embeddings", {
        method: "POST",
        signal: abortController.signal,
        headers: buildBearerJsonHeaders(config.apiKey),
        body: JSON.stringify({
          model: config.model,
          input: texts,
          input_type: inputType,
          output_dimension: config.dimensions,
          output_dtype: "float"
        })
      });
    }

    return await fetch(config.endpoint, {
      method: "POST",
      signal: abortController.signal,
      headers: buildBearerJsonHeaders(config.apiKey),
      body: JSON.stringify({
        model: config.model,
        input: texts,
        task: getJinaRetrievalTask(inputType),
        dimensions: config.dimensions,
        embedding_type: "float",
        normalized: true,
        truncate: false
      })
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw new AppError("Embedding generation timed out. Please retry document processing.", "PROCESSING_FAILED", 504);
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchEmbeddingResponseWithProviderGate(
  config: EmbeddingProviderConfig,
  texts: string[],
  inputType: EmbeddingInputType,
  attempt: number,
  shouldRecordRateLimitCooldown: boolean
): Promise<Response> {
  const state = getEmbeddingProviderRequestState(config.provider);
  const request = state.requestQueue.then(async () => {
    await waitForEmbeddingProviderCooldown(state);
    const response = await fetchEmbeddingResponse(config, texts, inputType);
    recordEmbeddingProviderRateLimitCooldown(state, response, attempt, shouldRecordRateLimitCooldown);
    return response;
  });

  state.requestQueue = request.then(
    () => undefined,
    () => undefined
  );

  return request;
}

function invalidEmbeddingProviderResponse(message: string): AppError {
  return new AppError(message, "PROCESSING_FAILED", 502);
}

function shouldSplitRejectedEmbeddingBatch(status: number, batchSize: number): boolean {
  if (!EMBEDDING_PROVIDER_BATCH_SPLIT_STATUSES.has(status)) {
    return false;
  }

  return batchSize > 1;
}

function splitRejectedEmbeddingItems<TItem>(items: TItem[]): TItem[][] {
  const midpoint = Math.ceil(items.length / 2);
  return [
    items.slice(0, midpoint),
    items.slice(midpoint)
  ];
}

async function createSplitEmbeddingBatchResults<TItem>(
  config: EmbeddingProviderConfig,
  items: TItem[],
  inputType: EmbeddingInputType,
  getText: (item: TItem) => string
): Promise<EmbeddingBatchResult<TItem>[]> {
  const splitBatches = splitRejectedEmbeddingItems(items);
  const results: EmbeddingBatchResult<TItem>[] = [];

  for (const splitBatch of splitBatches) {
    results.push(...(await createEmbeddingBatchResults(config, splitBatch, inputType, getText)));
  }

  return results;
}

export async function createEmbeddingBatchResults<TItem>(
  config: EmbeddingProviderConfig,
  items: TItem[],
  inputType: EmbeddingInputType,
  getText: (item: TItem) => string
): Promise<EmbeddingBatchResult<TItem>[]> {
  const texts = items.map(getText);

  for (let attempt = 0; attempt <= EMBEDDING_RATE_LIMIT_RETRY_ATTEMPTS; attempt += 1) {
    const shouldRetryRateLimitAfterDelay = attempt < EMBEDDING_RATE_LIMIT_RETRY_ATTEMPTS;
    const response = await fetchEmbeddingResponseWithProviderGate(
      config,
      texts,
      inputType,
      attempt,
      shouldRetryRateLimitAfterDelay
    );
    const retryAfterHeader = getResponseHeader(response, "retry-after");

    if (!response.ok && shouldSplitRejectedEmbeddingBatch(response.status, items.length)) {
      logServerInfo("Embedding provider rejected a large batch; retrying with smaller batches.", {
        provider: config.provider,
        status: response.status,
        batchSize: items.length,
        fallbackBatchSize: Math.ceil(items.length / 2),
        inputType
      });
      return createSplitEmbeddingBatchResults(config, items, inputType, getText);
    }

    if (response.status === 429 && attempt < EMBEDDING_RATE_LIMIT_RETRY_ATTEMPTS) {
      const retryAfterMs = getRateLimitRetryDelayMs(retryAfterHeader, attempt);
      logServerInfo("Embedding provider rate-limited a batch; retrying after delay.", {
        provider: config.provider,
        status: response.status,
        batchSize: items.length,
        retryAfterMs,
        attempt: attempt + 1,
        maxAttempts: EMBEDDING_RATE_LIMIT_RETRY_ATTEMPTS
      });
      await wait(retryAfterMs);
      continue;
    }

    if (!response.ok) {
      logServerError("Embedding provider request failed.", new Error("Embedding provider request failed."), {
        provider: config.provider,
        status: response.status,
        batchSize: items.length,
        inputType
      });
      throw new AppError("Embedding generation failed. Please retry document processing.", "PROCESSING_FAILED", 502);
    }

    const payload = parseEmbeddingResponse(await response.json());
    const embeddingsByIndex = new Map<number, EmbeddingVector>();
    for (const item of payload.data) {
      if (!Number.isInteger(item.index) || item.index < 0 || item.index >= texts.length || embeddingsByIndex.has(item.index)) {
        throw invalidEmbeddingProviderResponse("Embedding generation returned invalid results.");
      }

      try {
        embeddingsByIndex.set(item.index, validateEmbeddingVectorForStorage(item.embedding));
      } catch {
        throw invalidEmbeddingProviderResponse("Embedding generation returned invalid results.");
      }
    }

    if (embeddingsByIndex.size !== texts.length) {
      throw invalidEmbeddingProviderResponse("Embedding generation returned incomplete results.");
    }

    const embeddings = texts.map((_, index) => {
      const embedding = embeddingsByIndex.get(index);
      if (!embedding) {
        throw invalidEmbeddingProviderResponse("Embedding generation returned incomplete results.");
      }

      return embedding;
    });

    return [
      {
        items,
        embeddings
      }
    ];
  }

  throw new AppError("Embedding generation failed. Please retry document processing.", "PROCESSING_FAILED", 502);
}

export function createEmbeddingProviderBatchPlans<TItem>(
  config: EmbeddingProviderConfig,
  items: TItem[],
  inputType: EmbeddingInputType,
  getText: (item: TItem) => string
): EmbeddingBatchPlan<TItem>[] {
  return createEmbeddingBatchPlans(items, inputType, config, getText);
}

async function createEmbeddingBatch(
  config: EmbeddingProviderConfig,
  texts: string[],
  inputType: EmbeddingInputType
): Promise<EmbeddingVector[]> {
  const results = await createEmbeddingBatchResults(config, texts, inputType, (text) => text);
  return results.flatMap((result) => result.embeddings);
}

export async function createEmbeddings(
  texts: string[],
  inputType: EmbeddingInputType = "document",
  providerId?: EmbeddingProviderId
): Promise<EmbeddingVector[]> {
  if (texts.length === 0) {
    return [];
  }

  const config = requireEmbeddingProviderConfig(providerId);
  const batches = createEmbeddingBatchPlans(texts, inputType, config, (text) => text);
  const embeddings: EmbeddingVector[] = [];

  for (const batch of batches) {
    embeddings.push(...(await createEmbeddingBatch(config, batch.items, inputType)));
  }

  return embeddings;
}

export function getEmbeddingProviderStorageSummary(config: EmbeddingProviderConfig): {
  provider: EmbeddingProviderId;
  model: string;
  dimensions: number;
} {
  return {
    provider: config.provider,
    model: config.model,
    dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS
  };
}
