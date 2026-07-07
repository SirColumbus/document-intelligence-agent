import Anthropic from "@anthropic-ai/sdk";
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { AppError } from "@/lib/api-error";
import { getEnv } from "@/lib/env";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { ANTHROPIC_MODEL_CONCURRENCY_LIMIT as ANTHROPIC_MODEL_CONCURRENCY_LIMIT_VALUE } from "@/lib/services/processing/checklist-concurrency-policy";

export { ANTHROPIC_MODEL_CONCURRENCY_LIMIT } from "@/lib/services/processing/checklist-concurrency-policy";

export type ModelProviderId = "anthropic";
export type AnthropicModelOperation =
  | "document_type_detection"
  | "structured_extraction"
  | "checklist_finding"
  | "checklist_finding_batch"
  | "citation_support"
  | "citation_support_batch"
  | "document_question_answer";

type AnthropicModelCallInput = {
  operation: AnthropicModelOperation;
  params: MessageCreateParamsNonStreaming;
  onTelemetry?: (telemetry: AnthropicModelCallTelemetry) => void | Promise<void>;
};

type ModelProviderRequestState = {
  activeSlots: Set<number>;
  cooldownUntilMs: number;
  waiters: Array<() => void>;
};

export type AnthropicModelCallTelemetry = {
  provider: ModelProviderId;
  operation: AnthropicModelOperation;
  model: string;
  slotWaitMs: number;
  cooldownWaitMs: number;
  providerLatencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheCreationInputTokens: number | null;
  cacheReadInputTokens: number | null;
  estimatedCostUsd: number | null;
  retryCount: number;
  status: "completed" | "failed";
  providerStatus: number | null;
};

type AnthropicModelPricing = {
  inputUsdPerMillionTokens: number;
  outputUsdPerMillionTokens: number;
  cacheCreationUsdPerMillionTokens: number;
  cacheReadUsdPerMillionTokens: number;
};

export const ANTHROPIC_MODEL_REQUEST_TIMEOUT_MS = 60_000;
export const ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS = 3;
export const ANTHROPIC_MODEL_RATE_LIMIT_FALLBACK_BASE_DELAY_MS = 5_000;
export const ANTHROPIC_MODEL_RATE_LIMIT_FALLBACK_MAX_DELAY_MS = 60_000;

const providerRequestStates = new Map<ModelProviderId, ModelProviderRequestState>();

const ANTHROPIC_MODEL_PRICING_BY_FAMILY = {
  fable5: {
    inputUsdPerMillionTokens: 10,
    outputUsdPerMillionTokens: 50,
    cacheCreationUsdPerMillionTokens: 12.5,
    cacheReadUsdPerMillionTokens: 1
  },
  opus4: {
    inputUsdPerMillionTokens: 5,
    outputUsdPerMillionTokens: 25,
    cacheCreationUsdPerMillionTokens: 6.25,
    cacheReadUsdPerMillionTokens: 0.5
  },
  sonnet5: {
    inputUsdPerMillionTokens: 2,
    outputUsdPerMillionTokens: 10,
    cacheCreationUsdPerMillionTokens: 2.5,
    cacheReadUsdPerMillionTokens: 0.2
  },
  sonnet4: {
    inputUsdPerMillionTokens: 3,
    outputUsdPerMillionTokens: 15,
    cacheCreationUsdPerMillionTokens: 3.75,
    cacheReadUsdPerMillionTokens: 0.3
  },
  haiku45: {
    inputUsdPerMillionTokens: 1,
    outputUsdPerMillionTokens: 5,
    cacheCreationUsdPerMillionTokens: 1.25,
    cacheReadUsdPerMillionTokens: 0.1
  }
} as const satisfies Record<string, AnthropicModelPricing>;

export class ModelProviderBackpressureError extends AppError {
  readonly provider: ModelProviderId;
  readonly operation: AnthropicModelOperation;
  readonly model: string;
  readonly providerStatus: number | null;
  readonly retryAfterMs: number | null;
  readonly retryCount: number;

  constructor(input: {
    provider: ModelProviderId;
    operation: AnthropicModelOperation;
    model: string;
    providerStatus: number | null;
    retryAfterMs: number | null;
    retryCount: number;
  }) {
    super("Model provider is rate-limited. Please retry document processing.", "PROCESSING_FAILED", 503);
    this.provider = input.provider;
    this.operation = input.operation;
    this.model = input.model;
    this.providerStatus = input.providerStatus;
    this.retryAfterMs = input.retryAfterMs;
    this.retryCount = input.retryCount;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getModelProviderRequestState(provider: ModelProviderId): ModelProviderRequestState {
  const existingState = providerRequestStates.get(provider);
  if (existingState) {
    return existingState;
  }

  const nextState: ModelProviderRequestState = {
    activeSlots: new Set(),
    cooldownUntilMs: 0,
    waiters: []
  };
  providerRequestStates.set(provider, nextState);
  return nextState;
}

function getAvailableProviderRequestSlot(state: ModelProviderRequestState): number | null {
  for (let slot = 0; slot < ANTHROPIC_MODEL_CONCURRENCY_LIMIT_VALUE; slot += 1) {
    if (!state.activeSlots.has(slot)) {
      return slot;
    }
  }

  return null;
}

async function acquireProviderRequestSlot(state: ModelProviderRequestState): Promise<number> {
  let slot = getAvailableProviderRequestSlot(state);
  while (slot === null) {
    await new Promise<void>((resolve) => {
      state.waiters.push(resolve);
    });
    slot = getAvailableProviderRequestSlot(state);
  }

  state.activeSlots.add(slot);
  return slot;
}

function releaseProviderRequestSlot(state: ModelProviderRequestState, slot: number): void {
  state.activeSlots.delete(slot);
  const nextWaiter = state.waiters.shift();
  if (nextWaiter) {
    nextWaiter();
  }
}

async function waitForProviderCooldown(state: ModelProviderRequestState): Promise<number> {
  const waitMs = state.cooldownUntilMs - Date.now();
  if (waitMs > 0) {
    await wait(waitMs);
    return waitMs;
  }

  return 0;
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
      ANTHROPIC_MODEL_RATE_LIMIT_FALLBACK_BASE_DELAY_MS * (2 ** attempt),
      ANTHROPIC_MODEL_RATE_LIMIT_FALLBACK_MAX_DELAY_MS
    );
}

function getErrorStatus(error: unknown): number | null {
  if (!isRecord(error) || typeof error.status !== "number") {
    return null;
  }

  return error.status;
}

function getErrorType(error: unknown): string | null {
  if (!isRecord(error) || typeof error.type !== "string") {
    return null;
  }

  return error.type;
}

function getErrorHeaders(error: unknown): Headers | null {
  if (!isRecord(error) || !(error.headers instanceof Headers)) {
    return null;
  }

  return error.headers;
}

function getErrorName(error: unknown): string | null {
  return error instanceof Error ? error.name : null;
}

function normalizeTokenCount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

function getAnthropicModelPricing(model: string): AnthropicModelPricing | null {
  const normalizedModel = model.toLowerCase();

  if (normalizedModel.includes("fable-5") || normalizedModel.includes("fable5")) {
    return ANTHROPIC_MODEL_PRICING_BY_FAMILY.fable5;
  }

  if (normalizedModel.includes("sonnet-5") || normalizedModel.includes("sonnet5")) {
    return ANTHROPIC_MODEL_PRICING_BY_FAMILY.sonnet5;
  }

  if (normalizedModel.includes("sonnet-4") || normalizedModel.includes("sonnet4")) {
    return ANTHROPIC_MODEL_PRICING_BY_FAMILY.sonnet4;
  }

  if (normalizedModel.includes("opus-4") || normalizedModel.includes("opus4")) {
    return ANTHROPIC_MODEL_PRICING_BY_FAMILY.opus4;
  }

  if (normalizedModel.includes("haiku-4-5") || normalizedModel.includes("haiku-4.5") || normalizedModel.includes("haiku45")) {
    return ANTHROPIC_MODEL_PRICING_BY_FAMILY.haiku45;
  }

  return null;
}

function estimateAnthropicModelCostUsd(input: {
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheCreationInputTokens: number | null;
  cacheReadInputTokens: number | null;
}): number | null {
  if (
    input.inputTokens === null &&
    input.outputTokens === null &&
    input.cacheCreationInputTokens === null &&
    input.cacheReadInputTokens === null
  ) {
    return null;
  }

  const pricing = getAnthropicModelPricing(input.model);
  if (!pricing) {
    return null;
  }

  const costUsd = (
    ((input.inputTokens ?? 0) * pricing.inputUsdPerMillionTokens) +
    ((input.outputTokens ?? 0) * pricing.outputUsdPerMillionTokens) +
    ((input.cacheCreationInputTokens ?? 0) * pricing.cacheCreationUsdPerMillionTokens) +
    ((input.cacheReadInputTokens ?? 0) * pricing.cacheReadUsdPerMillionTokens)
  ) / 1_000_000;

  return Number(costUsd.toFixed(8));
}

function getAnthropicUsageTelemetry(message: Message, model: string): Pick<
  AnthropicModelCallTelemetry,
  "inputTokens" | "outputTokens" | "cacheCreationInputTokens" | "cacheReadInputTokens" | "estimatedCostUsd"
> {
  const usage: Record<string, unknown> = isRecord(message.usage) ? message.usage : {};
  const inputTokens = normalizeTokenCount(typeof usage.input_tokens === "number" ? usage.input_tokens : null);
  const outputTokens = normalizeTokenCount(typeof usage.output_tokens === "number" ? usage.output_tokens : null);
  const cacheCreationInputTokens = normalizeTokenCount(
    typeof usage.cache_creation_input_tokens === "number" ? usage.cache_creation_input_tokens : null
  );
  const cacheReadInputTokens = normalizeTokenCount(
    typeof usage.cache_read_input_tokens === "number" ? usage.cache_read_input_tokens : null
  );

  return {
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    estimatedCostUsd: estimateAnthropicModelCostUsd({
      model,
      inputTokens,
      outputTokens,
      cacheCreationInputTokens,
      cacheReadInputTokens
    })
  };
}

function emptyAnthropicUsageTelemetry(): Pick<
  AnthropicModelCallTelemetry,
  "inputTokens" | "outputTokens" | "cacheCreationInputTokens" | "cacheReadInputTokens" | "estimatedCostUsd"
> {
  return {
    inputTokens: null,
    outputTokens: null,
    cacheCreationInputTokens: null,
    cacheReadInputTokens: null,
    estimatedCostUsd: null
  };
}

function isAnthropicRateLimitError(error: unknown): boolean {
  return getErrorStatus(error) === 429 || getErrorType(error) === "rate_limit_error";
}

export function isModelProviderBackpressureError(error: unknown): error is ModelProviderBackpressureError {
  return error instanceof ModelProviderBackpressureError;
}

function isAnthropicTimeoutError(error: unknown): boolean {
  return getErrorType(error) === "timeout_error" || getErrorName(error) === "APIConnectionTimeoutError";
}

function isRetryableAnthropicError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status !== null) {
    return status === 408 || status === 409 || status === 429 || status >= 500;
  }

  return getErrorName(error) === "APIConnectionError";
}

function safeProviderError(error: unknown): AppError {
  if (isAnthropicTimeoutError(error)) {
    return new AppError("Model provider timed out. Please retry document processing.", "PROCESSING_FAILED", 504);
  }

  if (isAnthropicRateLimitError(error)) {
    return new ModelProviderBackpressureError({
      provider: "anthropic",
      operation: "structured_extraction",
      model: "unknown",
      providerStatus: getErrorStatus(error),
      retryAfterMs: parseRetryAfterMs(getRetryAfterHeader(error)),
      retryCount: ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
    });
  }

  return new AppError("Model provider request failed. Please retry document processing.", "PROCESSING_FAILED", 502);
}

function safeAppModelProviderError(error: AppError): AppError {
  if (error instanceof ModelProviderBackpressureError) {
    return error;
  }

  if (error.status === 504) {
    return new AppError("Model provider timed out. Please retry document processing.", "PROCESSING_FAILED", 504);
  }

  return new AppError(
    "Model provider request failed. Please retry document processing.",
    "PROCESSING_FAILED",
    error.status >= 500 && error.status <= 599 ? error.status : 502
  );
}

function logAnthropicModelProviderFailure(
  input: AnthropicModelCallInput,
  error: AppError,
  status: number | null
): void {
  logServerError("Anthropic model provider request failed.", error, {
    provider: "anthropic",
    operation: input.operation,
    model: input.params.model,
    status
  });
}

function getRetryAfterHeader(error: unknown): string | null {
  return getErrorHeaders(error)?.get("retry-after") ?? null;
}

function createAnthropicClient(): Anthropic {
  const env = getEnv();
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}

async function createAnthropicMessageAttempt(input: AnthropicModelCallInput): Promise<Message> {
  return createAnthropicClient().messages.create(input.params, {
    maxRetries: 0,
    timeout: ANTHROPIC_MODEL_REQUEST_TIMEOUT_MS
  });
}

async function emitAnthropicModelCallTelemetry(
  input: AnthropicModelCallInput,
  telemetry: AnthropicModelCallTelemetry
): Promise<void> {
  if (!input.onTelemetry) {
    return;
  }

  try {
    await input.onTelemetry(telemetry);
  } catch (error) {
    logServerError("Anthropic model provider telemetry callback failed.", error, {
      provider: telemetry.provider,
      operation: telemetry.operation,
      model: telemetry.model,
      status: telemetry.status,
      providerStatus: telemetry.providerStatus
    });
  }
}

export function getAnthropicMessageText(response: Message): string {
  return response.content
    .filter((block): block is Extract<(typeof response.content)[number], { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

export async function createAnthropicMessage(input: AnthropicModelCallInput): Promise<Message> {
  const provider: ModelProviderId = "anthropic";
  const state = getModelProviderRequestState(provider);
  const slotWaitStartedAt = Date.now();
  const slot = await acquireProviderRequestSlot(state);
  const slotWaitMs = Math.max(Date.now() - slotWaitStartedAt, 0);
  let cooldownWaitMs = 0;
  let providerLatencyMs = 0;
  let retryCount = 0;

  try {
    for (let attempt = 0; attempt <= ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS; attempt += 1) {
      const currentCooldownWaitMs = await waitForProviderCooldown(state);
      if (currentCooldownWaitMs > 0) {
        cooldownWaitMs += currentCooldownWaitMs;
        logServerInfo("Anthropic model provider cooldown wait completed.", {
          provider,
          operation: input.operation,
          model: input.params.model,
          cooldownWaitMs: currentCooldownWaitMs,
          attempt,
          maxAttempts: ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
        });
      }

      const providerAttemptStartedAt = Date.now();
      try {
        const message = await createAnthropicMessageAttempt(input);
        const responseModel = typeof message.model === "string" ? message.model : input.params.model;
        providerLatencyMs += Math.max(Date.now() - providerAttemptStartedAt, 0);
        await emitAnthropicModelCallTelemetry(input, {
          provider,
          operation: input.operation,
          model: responseModel,
          slotWaitMs,
          cooldownWaitMs,
          providerLatencyMs,
          ...getAnthropicUsageTelemetry(message, responseModel),
          retryCount,
          status: "completed",
          providerStatus: null
        });
        return message;
      } catch (error) {
        providerLatencyMs += Math.max(Date.now() - providerAttemptStartedAt, 0);

        if (error instanceof AppError) {
          const safeError = safeAppModelProviderError(error);
          await emitAnthropicModelCallTelemetry(input, {
            provider,
            operation: input.operation,
            model: error instanceof ModelProviderBackpressureError ? error.model : input.params.model,
            slotWaitMs,
            cooldownWaitMs,
            providerLatencyMs,
            ...emptyAnthropicUsageTelemetry(),
            retryCount: error instanceof ModelProviderBackpressureError ? error.retryCount : retryCount,
            status: "failed",
            providerStatus: error instanceof ModelProviderBackpressureError ? error.providerStatus : error.status
          });
          logAnthropicModelProviderFailure(input, safeError, error.status);
          throw safeError;
        }

        const status = getErrorStatus(error);
        const retryAfterMs = isAnthropicRateLimitError(error)
          ? getRateLimitRetryDelayMs(getRetryAfterHeader(error), attempt)
          : null;

        if (retryAfterMs !== null) {
          state.cooldownUntilMs = Math.max(state.cooldownUntilMs, Date.now() + retryAfterMs);
        } else if (state.cooldownUntilMs <= Date.now()) {
          state.cooldownUntilMs = 0;
        }

        if (
          !isAnthropicTimeoutError(error) &&
          isRetryableAnthropicError(error) &&
          attempt < ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
        ) {
          retryCount += 1;
          const retryDelayMs = retryAfterMs ?? 1_000 * (2 ** attempt);
          logServerInfo("Anthropic model provider returned a retryable failure; retrying after delay.", {
            provider,
            operation: input.operation,
            model: input.params.model,
            status,
            retryAfterMs: retryDelayMs,
            attempt: attempt + 1,
            maxAttempts: ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
          });
          await wait(retryDelayMs);
          continue;
        }

        const safeError = isAnthropicRateLimitError(error)
          ? new ModelProviderBackpressureError({
              provider,
              operation: input.operation,
              model: input.params.model,
              providerStatus: status,
              retryAfterMs,
              retryCount: attempt
          })
          : safeProviderError(error);
        await emitAnthropicModelCallTelemetry(input, {
          provider,
          operation: input.operation,
          model: input.params.model,
          slotWaitMs,
          cooldownWaitMs,
          providerLatencyMs,
          ...emptyAnthropicUsageTelemetry(),
          retryCount,
          status: "failed",
          providerStatus: status
        });
        logAnthropicModelProviderFailure(input, safeError, status);
        throw safeError;
      }
    }
  } finally {
    releaseProviderRequestSlot(state, slot);
  }

  throw new AppError("Model provider request failed. Please retry document processing.", "PROCESSING_FAILED", 502);
}

export function resetAnthropicModelCallStateForTests(): void {
  providerRequestStates.clear();
}
