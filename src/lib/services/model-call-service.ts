import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { AppError } from "@/lib/api-error";
import {
  getModelProviderIdForOperation,
  requireAnthropicModelConfig,
  requireModelProviderConfig,
  type ModelProviderConfig,
  type ModelProviderId
} from "@/lib/env";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { ANTHROPIC_MODEL_CONCURRENCY_LIMIT as ANTHROPIC_MODEL_CONCURRENCY_LIMIT_VALUE } from "@/lib/services/processing/checklist-concurrency-policy";

export { ANTHROPIC_MODEL_CONCURRENCY_LIMIT } from "@/lib/services/processing/checklist-concurrency-policy";

export type AnthropicModelOperation =
  | "document_type_detection"
  | "structured_extraction"
  | "checklist_finding"
  | "checklist_finding_batch"
  | "citation_support"
  | "citation_support_batch"
  | "document_question_answer";

export type ModelMessageContentBlock = {
  type: string;
  text?: string;
};

export type ModelMessage = {
  model: string;
  type?: string;
  content: ModelMessageContentBlock[];
  usage?: unknown;
};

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

type ModelPricing = {
  inputUsdPerMillionTokens: number;
  outputUsdPerMillionTokens: number;
  cacheCreationUsdPerMillionTokens: number;
  cacheReadUsdPerMillionTokens: number;
};

type UsageTelemetry = Pick<
  AnthropicModelCallTelemetry,
  "inputTokens" | "outputTokens" | "cacheCreationInputTokens" | "cacheReadInputTokens" | "estimatedCostUsd"
>;

type GlmChatCompletionRequest = {
  model: string;
  messages: Array<{
    role: "system" | "user" | "assistant";
    content: string;
  }>;
  stream: false;
  do_sample?: boolean;
  temperature?: number;
  max_tokens?: number;
  response_format?: {
    type: "json_object";
  };
  thinking?: {
    type: "disabled";
  };
};

const glmUsageSchema = z.object({
  prompt_tokens: z.number().finite().nonnegative().optional(),
  completion_tokens: z.number().finite().nonnegative().optional(),
  prompt_tokens_details: z.object({
    cached_tokens: z.number().finite().nonnegative().optional()
  }).optional(),
  total_tokens: z.number().finite().nonnegative().optional()
}).passthrough();

const glmChatCompletionSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  choices: z.array(z.object({
    message: z.object({
      content: z.string().nullable().optional()
    }).passthrough(),
    finish_reason: z.string().nullable().optional()
  }).passthrough()).min(1),
  usage: glmUsageSchema.optional()
}).passthrough();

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
} as const satisfies Record<string, ModelPricing>;

const GLM_MODEL_PRICING_BY_MODEL = {
  "glm-5.2": {
    inputUsdPerMillionTokens: 1.4,
    outputUsdPerMillionTokens: 4.4,
    cacheCreationUsdPerMillionTokens: 1.4,
    cacheReadUsdPerMillionTokens: 0.26
  },
  "glm-5.1": {
    inputUsdPerMillionTokens: 1.4,
    outputUsdPerMillionTokens: 4.4,
    cacheCreationUsdPerMillionTokens: 1.4,
    cacheReadUsdPerMillionTokens: 0.26
  },
  "glm-5": {
    inputUsdPerMillionTokens: 1,
    outputUsdPerMillionTokens: 3.2,
    cacheCreationUsdPerMillionTokens: 1,
    cacheReadUsdPerMillionTokens: 0.2
  },
  "glm-5-turbo": {
    inputUsdPerMillionTokens: 1.2,
    outputUsdPerMillionTokens: 4,
    cacheCreationUsdPerMillionTokens: 1.2,
    cacheReadUsdPerMillionTokens: 0.24
  },
  "glm-4.7": {
    inputUsdPerMillionTokens: 0.6,
    outputUsdPerMillionTokens: 2.2,
    cacheCreationUsdPerMillionTokens: 0.6,
    cacheReadUsdPerMillionTokens: 0.11
  },
  "glm-4.7-flashx": {
    inputUsdPerMillionTokens: 0.07,
    outputUsdPerMillionTokens: 0.4,
    cacheCreationUsdPerMillionTokens: 0.07,
    cacheReadUsdPerMillionTokens: 0.01
  },
  "glm-4.7-flash": {
    inputUsdPerMillionTokens: 0,
    outputUsdPerMillionTokens: 0,
    cacheCreationUsdPerMillionTokens: 0,
    cacheReadUsdPerMillionTokens: 0
  },
  "glm-4.6": {
    inputUsdPerMillionTokens: 0.6,
    outputUsdPerMillionTokens: 2.2,
    cacheCreationUsdPerMillionTokens: 0.6,
    cacheReadUsdPerMillionTokens: 0.11
  },
  "glm-4.5": {
    inputUsdPerMillionTokens: 0.6,
    outputUsdPerMillionTokens: 2.2,
    cacheCreationUsdPerMillionTokens: 0.6,
    cacheReadUsdPerMillionTokens: 0.11
  },
  "glm-4.5-x": {
    inputUsdPerMillionTokens: 2.2,
    outputUsdPerMillionTokens: 8.9,
    cacheCreationUsdPerMillionTokens: 2.2,
    cacheReadUsdPerMillionTokens: 0.45
  },
  "glm-4.5-air": {
    inputUsdPerMillionTokens: 0.2,
    outputUsdPerMillionTokens: 1.1,
    cacheCreationUsdPerMillionTokens: 0.2,
    cacheReadUsdPerMillionTokens: 0.03
  },
  "glm-4.5-airx": {
    inputUsdPerMillionTokens: 1.1,
    outputUsdPerMillionTokens: 4.5,
    cacheCreationUsdPerMillionTokens: 1.1,
    cacheReadUsdPerMillionTokens: 0.22
  },
  "glm-4.5-flash": {
    inputUsdPerMillionTokens: 0,
    outputUsdPerMillionTokens: 0,
    cacheCreationUsdPerMillionTokens: 0,
    cacheReadUsdPerMillionTokens: 0
  },
  "glm-4-32b-0414-128k": {
    inputUsdPerMillionTokens: 0.1,
    outputUsdPerMillionTokens: 0.1,
    cacheCreationUsdPerMillionTokens: 0.1,
    cacheReadUsdPerMillionTokens: 0.1
  }
} as const satisfies Record<string, ModelPricing>;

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

export class ModelProviderSpendCapError extends AppError {
  readonly provider: ModelProviderId;
  readonly operation: AnthropicModelOperation;
  readonly model: string;
  readonly maxUsdPerCall: number;
  readonly estimatedMaxUsd: number | null;

  constructor(input: {
    provider: ModelProviderId;
    operation: AnthropicModelOperation;
    model: string;
    maxUsdPerCall: number;
    estimatedMaxUsd: number | null;
  }) {
    super("Model provider call blocked by configured spend cap.", "PROCESSING_FAILED", 402);
    this.provider = input.provider;
    this.operation = input.operation;
    this.model = input.model;
    this.maxUsdPerCall = input.maxUsdPerCall;
    this.estimatedMaxUsd = input.estimatedMaxUsd;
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

function getAnthropicModelPricing(model: string): ModelPricing | null {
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

function getGlmModelPricing(model: string): ModelPricing | null {
  return GLM_MODEL_PRICING_BY_MODEL[model.toLowerCase() as keyof typeof GLM_MODEL_PRICING_BY_MODEL] ?? null;
}

function getModelPricing(provider: ModelProviderId, model: string): ModelPricing | null {
  return provider === "glm" ? getGlmModelPricing(model) : getAnthropicModelPricing(model);
}

function estimateModelCostUsd(input: {
  provider: ModelProviderId;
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

  const pricing = getModelPricing(input.provider, input.model);
  if (!pricing) {
    return null;
  }

  const cacheReadTokens = input.cacheReadInputTokens ?? 0;
  const cacheCreationTokens = input.cacheCreationInputTokens ?? 0;
  const regularInputTokens = Math.max((input.inputTokens ?? 0) - cacheReadTokens - cacheCreationTokens, 0);
  const costUsd = (
    (regularInputTokens * pricing.inputUsdPerMillionTokens) +
    ((input.outputTokens ?? 0) * pricing.outputUsdPerMillionTokens) +
    (cacheCreationTokens * pricing.cacheCreationUsdPerMillionTokens) +
    (cacheReadTokens * pricing.cacheReadUsdPerMillionTokens)
  ) / 1_000_000;

  return Number(costUsd.toFixed(8));
}

function getAnthropicUsageTelemetry(message: ModelMessage, model: string): UsageTelemetry {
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
    estimatedCostUsd: estimateModelCostUsd({
      provider: "anthropic",
      model,
      inputTokens,
      outputTokens,
      cacheCreationInputTokens,
      cacheReadInputTokens
    })
  };
}

function getGlmUsageTelemetry(usage: z.infer<typeof glmUsageSchema> | undefined, model: string): UsageTelemetry {
  const inputTokens = normalizeTokenCount(usage?.prompt_tokens ?? null);
  const outputTokens = normalizeTokenCount(usage?.completion_tokens ?? null);
  const cacheReadInputTokens = normalizeTokenCount(usage?.prompt_tokens_details?.cached_tokens ?? null);
  const cacheCreationInputTokens = null;

  return {
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    estimatedCostUsd: estimateModelCostUsd({
      provider: "glm",
      model,
      inputTokens,
      outputTokens,
      cacheCreationInputTokens,
      cacheReadInputTokens
    })
  };
}

function emptyModelUsageTelemetry(): UsageTelemetry {
  return {
    inputTokens: null,
    outputTokens: null,
    cacheCreationInputTokens: null,
    cacheReadInputTokens: null,
    estimatedCostUsd: null
  };
}

function isRateLimitError(error: unknown): boolean {
  return getErrorStatus(error) === 429 || getErrorType(error) === "rate_limit_error";
}

export function isModelProviderBackpressureError(error: unknown): error is ModelProviderBackpressureError {
  return error instanceof ModelProviderBackpressureError;
}

export function isModelProviderSpendCapError(error: unknown): error is ModelProviderSpendCapError {
  return error instanceof ModelProviderSpendCapError;
}

export function isModelProviderControlError(error: unknown): error is ModelProviderBackpressureError | ModelProviderSpendCapError {
  return isModelProviderBackpressureError(error) || isModelProviderSpendCapError(error);
}

function isTimeoutError(error: unknown): boolean {
  return getErrorType(error) === "timeout_error" || getErrorName(error) === "APIConnectionTimeoutError" || getErrorName(error) === "AbortError";
}

function isRetryableProviderError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status !== null) {
    return status === 408 || status === 409 || status === 429 || status >= 500;
  }

  return getErrorName(error) === "APIConnectionError";
}

function safeProviderError(error: unknown, provider: ModelProviderId, operation: AnthropicModelOperation, model: string): AppError {
  if (isTimeoutError(error)) {
    return new AppError("Model provider timed out. Please retry document processing.", "PROCESSING_FAILED", 504);
  }

  if (isRateLimitError(error)) {
    return new ModelProviderBackpressureError({
      provider,
      operation,
      model,
      providerStatus: getErrorStatus(error),
      retryAfterMs: parseRetryAfterMs(getRetryAfterHeader(error)),
      retryCount: ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
    });
  }

  return new AppError("Model provider request failed. Please retry document processing.", "PROCESSING_FAILED", 502);
}

function safeAppModelProviderError(error: AppError): AppError {
  if (error instanceof ModelProviderBackpressureError || error instanceof ModelProviderSpendCapError) {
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

function logModelProviderFailure(
  input: AnthropicModelCallInput,
  provider: ModelProviderId,
  model: string,
  error: AppError,
  status: number | null
): void {
  logServerError("Model provider request failed.", error, {
    provider,
    operation: input.operation,
    model,
    status
  });
}

function getRetryAfterHeader(error: unknown): string | null {
  return getErrorHeaders(error)?.get("retry-after") ?? null;
}

function createAnthropicClient(config: Extract<ModelProviderConfig, { provider: "anthropic" }>): Anthropic {
  return new Anthropic({ apiKey: config.apiKey });
}

export function getConfiguredModelName(operation: AnthropicModelOperation): string {
  return requireModelProviderConfig(getModelProviderIdForOperation(operation)).model;
}

async function createAnthropicMessageAttempt(
  input: AnthropicModelCallInput,
  config: Extract<ModelProviderConfig, { provider: "anthropic" }>
): Promise<ModelMessage> {
  return createAnthropicClient(config).messages.create(input.params, {
    maxRetries: 0,
    timeout: ANTHROPIC_MODEL_REQUEST_TIMEOUT_MS
  });
}

function flattenAnthropicContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (!Array.isArray(content)) {
    return "";
  }

  return content.flatMap((block) => {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      return [block.text];
    }

    return [];
  }).join("\n");
}

function buildGlmRequest(input: AnthropicModelCallInput, model: string): GlmChatCompletionRequest {
  const systemMessages = Array.isArray(input.params.system)
    ? input.params.system.map((item) => flattenAnthropicContent(item)).filter((content) => content.length > 0)
    : typeof input.params.system === "string"
      ? [input.params.system]
      : [];
  const messages: GlmChatCompletionRequest["messages"] = [
    ...systemMessages.map((content) => ({ role: "system" as const, content })),
    ...input.params.messages.flatMap((message) => {
      const content = flattenAnthropicContent(message.content);
      if (content.length === 0 || (message.role !== "user" && message.role !== "assistant")) {
        return [];
      }

      return [{
        role: message.role,
        content
      }];
    })
  ];

  return {
    model,
    messages,
    stream: false,
    ...(typeof input.params.temperature === "number" ? { temperature: Math.max(Math.min(input.params.temperature, 1), 0) } : {}),
    ...(typeof input.params.max_tokens === "number" ? { max_tokens: input.params.max_tokens } : {}),
    ...(input.params.temperature === 0 ? { do_sample: false } : {}),
    response_format: {
      type: "json_object"
    },
    thinking: {
      type: "disabled"
    }
  };
}

function getRequestTextLengthUpperBound(input: AnthropicModelCallInput): number {
  const request = buildGlmRequest(input, input.params.model);
  return request.messages.reduce((total, message) => total + message.content.length, 0);
}

function estimateMaxRequestCostUsd(input: AnthropicModelCallInput, provider: ModelProviderId, model: string): number | null {
  const pricing = getModelPricing(provider, model);
  if (!pricing) {
    return null;
  }

  const inputTokenUpperBound = getRequestTextLengthUpperBound(input);
  const maxOutputTokens = typeof input.params.max_tokens === "number" ? input.params.max_tokens : 0;
  const costUsd = (
    (inputTokenUpperBound * pricing.inputUsdPerMillionTokens) +
    (maxOutputTokens * pricing.outputUsdPerMillionTokens)
  ) / 1_000_000;

  return Number(costUsd.toFixed(8));
}

function enforceSpendCap(input: AnthropicModelCallInput, config: ModelProviderConfig): void {
  if (typeof config.maxUsdPerCall !== "number") {
    return;
  }

  const estimatedMaxUsd = estimateMaxRequestCostUsd(input, config.provider, config.model);
  if (estimatedMaxUsd === null || estimatedMaxUsd > config.maxUsdPerCall) {
    throw new ModelProviderSpendCapError({
      provider: config.provider,
      operation: input.operation,
      model: config.model,
      maxUsdPerCall: config.maxUsdPerCall,
      estimatedMaxUsd
    });
  }
}

async function createGlmMessageAttempt(
  input: AnthropicModelCallInput,
  config: Extract<ModelProviderConfig, { provider: "glm" }>
): Promise<{ message: ModelMessage; usage: UsageTelemetry }> {
  const request = buildGlmRequest(input, config.model);
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, ANTHROPIC_MODEL_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${config.endpoint.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${config.apiKey}`,
        "content-type": "application/json",
        "accept-language": "en-US,en"
      },
      body: JSON.stringify(request),
      signal: controller.signal
    });

    if (!response.ok) {
      throw Object.assign(new Error("GLM provider request failed."), {
        status: response.status,
        headers: response.headers
      });
    }

    const parsed = glmChatCompletionSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new AppError("Model provider returned an invalid response.", "PROCESSING_FAILED", 502);
    }

    const text = parsed.data.choices.map((choice) => choice.message.content ?? "").filter((content) => content.length > 0).join("\n");
    const model = parsed.data.model ?? config.model;
    return {
      message: {
        type: "message",
        model,
        content: [
          {
            type: "text",
            text
          }
        ],
        usage: {
          input_tokens: parsed.data.usage?.prompt_tokens ?? null,
          output_tokens: parsed.data.usage?.completion_tokens ?? null,
          cache_creation_input_tokens: null,
          cache_read_input_tokens: parsed.data.usage?.prompt_tokens_details?.cached_tokens ?? null
        }
      },
      usage: getGlmUsageTelemetry(parsed.data.usage, model)
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function emitModelCallTelemetry(
  input: AnthropicModelCallInput,
  telemetry: AnthropicModelCallTelemetry
): Promise<void> {
  if (!input.onTelemetry) {
    return;
  }

  try {
    await input.onTelemetry(telemetry);
  } catch (error) {
    logServerError("Model provider telemetry callback failed.", error, {
      provider: telemetry.provider,
      operation: telemetry.operation,
      model: telemetry.model,
      status: telemetry.status,
      providerStatus: telemetry.providerStatus
    });
  }
}

export function getAnthropicMessageText(response: Pick<ModelMessage, "content">): string {
  return response.content
    .filter((block): block is ModelMessageContentBlock & { text: string } => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

async function createProviderMessageAttempt(
  input: AnthropicModelCallInput,
  config: ModelProviderConfig
): Promise<{ message: ModelMessage; usage: UsageTelemetry }> {
  if (config.provider === "glm") {
    return createGlmMessageAttempt(input, config);
  }

  const message = await createAnthropicMessageAttempt(input, config);
  const responseModel = typeof message.model === "string" && message.model.trim().length > 0 ? message.model : config.model;
  return {
    message: {
      ...message,
      model: responseModel
    },
    usage: getAnthropicUsageTelemetry(message, responseModel)
  };
}

export async function createAnthropicMessage(input: AnthropicModelCallInput): Promise<ModelMessage> {
  const provider = getModelProviderIdForOperation(input.operation);
  const config = requireModelProviderConfig(provider);
  enforceSpendCap(input, config);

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
        logServerInfo("Model provider cooldown wait completed.", {
          provider,
          operation: input.operation,
          model: config.model,
          cooldownWaitMs: currentCooldownWaitMs,
          attempt,
          maxAttempts: ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
        });
      }

      const providerAttemptStartedAt = Date.now();
      try {
        const result = await createProviderMessageAttempt(input, config);
        const responseModel = typeof result.message.model === "string" && result.message.model.trim().length > 0 ? result.message.model : config.model;
        providerLatencyMs += Math.max(Date.now() - providerAttemptStartedAt, 0);
        await emitModelCallTelemetry(input, {
          provider,
          operation: input.operation,
          model: responseModel,
          slotWaitMs,
          cooldownWaitMs,
          providerLatencyMs,
          ...result.usage,
          retryCount,
          status: "completed",
          providerStatus: null
        });
        return result.message;
      } catch (error) {
        providerLatencyMs += Math.max(Date.now() - providerAttemptStartedAt, 0);

        if (error instanceof AppError) {
          const safeError = safeAppModelProviderError(error);
          await emitModelCallTelemetry(input, {
            provider,
            operation: input.operation,
            model: error instanceof ModelProviderBackpressureError || error instanceof ModelProviderSpendCapError ? error.model : config.model,
            slotWaitMs,
            cooldownWaitMs,
            providerLatencyMs,
            ...emptyModelUsageTelemetry(),
            retryCount: error instanceof ModelProviderBackpressureError ? error.retryCount : retryCount,
            status: "failed",
            providerStatus: error instanceof ModelProviderBackpressureError ? error.providerStatus : error.status
          });
          logModelProviderFailure(input, provider, config.model, safeError, error.status);
          throw safeError;
        }

        const status = getErrorStatus(error);
        const retryAfterMs = isRateLimitError(error)
          ? getRateLimitRetryDelayMs(getRetryAfterHeader(error), attempt)
          : null;

        if (retryAfterMs !== null) {
          state.cooldownUntilMs = Math.max(state.cooldownUntilMs, Date.now() + retryAfterMs);
        } else if (state.cooldownUntilMs <= Date.now()) {
          state.cooldownUntilMs = 0;
        }

        if (
          !isTimeoutError(error) &&
          isRetryableProviderError(error) &&
          attempt < ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
        ) {
          retryCount += 1;
          const retryDelayMs = retryAfterMs ?? 1_000 * (2 ** attempt);
          logServerInfo("Model provider returned a retryable failure; retrying after delay.", {
            provider,
            operation: input.operation,
            model: config.model,
            status,
            retryAfterMs: retryDelayMs,
            attempt: attempt + 1,
            maxAttempts: ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS
          });
          await wait(retryDelayMs);
          continue;
        }

        const safeError = isRateLimitError(error)
          ? new ModelProviderBackpressureError({
              provider,
              operation: input.operation,
              model: config.model,
              providerStatus: status,
              retryAfterMs,
              retryCount: attempt
          })
          : safeProviderError(error, provider, input.operation, config.model);
        await emitModelCallTelemetry(input, {
          provider,
          operation: input.operation,
          model: config.model,
          slotWaitMs,
          cooldownWaitMs,
          providerLatencyMs,
          ...emptyModelUsageTelemetry(),
          retryCount,
          status: "failed",
          providerStatus: status
        });
        logModelProviderFailure(input, provider, config.model, safeError, status);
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

export function getDefaultAnthropicModelNameForTests(): string {
  return requireAnthropicModelConfig().model;
}
