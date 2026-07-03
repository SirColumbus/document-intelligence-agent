import Anthropic from "@anthropic-ai/sdk";
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { AppError } from "@/lib/api-error";
import { getEnv } from "@/lib/env";
import { logServerError, logServerInfo } from "@/lib/server/logger";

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
};

type ModelProviderRequestState = {
  activeSlots: Set<number>;
  cooldownUntilMs: number;
  waiters: Array<() => void>;
};

export const ANTHROPIC_MODEL_REQUEST_TIMEOUT_MS = 60_000;
export const ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS = 3;
export const ANTHROPIC_MODEL_RATE_LIMIT_FALLBACK_BASE_DELAY_MS = 5_000;
export const ANTHROPIC_MODEL_RATE_LIMIT_FALLBACK_MAX_DELAY_MS = 60_000;
export const ANTHROPIC_MODEL_CONCURRENCY_LIMIT = 2;

const providerRequestStates = new Map<ModelProviderId, ModelProviderRequestState>();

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
  for (let slot = 0; slot < ANTHROPIC_MODEL_CONCURRENCY_LIMIT; slot += 1) {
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

async function waitForProviderCooldown(state: ModelProviderRequestState): Promise<void> {
  const waitMs = state.cooldownUntilMs - Date.now();
  if (waitMs > 0) {
    await wait(waitMs);
  }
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

function isAnthropicRateLimitError(error: unknown): boolean {
  return getErrorStatus(error) === 429 || getErrorType(error) === "rate_limit_error";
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
    return new AppError("Model provider is rate-limited. Please retry document processing.", "PROCESSING_FAILED", 503);
  }

  return new AppError("Model provider request failed. Please retry document processing.", "PROCESSING_FAILED", 502);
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

export function getAnthropicMessageText(response: Message): string {
  return response.content
    .filter((block): block is Extract<(typeof response.content)[number], { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

export async function createAnthropicMessage(input: AnthropicModelCallInput): Promise<Message> {
  const provider: ModelProviderId = "anthropic";
  const state = getModelProviderRequestState(provider);
  const slot = await acquireProviderRequestSlot(state);

  try {
    for (let attempt = 0; attempt <= ANTHROPIC_MODEL_RATE_LIMIT_RETRY_ATTEMPTS; attempt += 1) {
      await waitForProviderCooldown(state);

      try {
        return await createAnthropicMessageAttempt(input);
      } catch (error) {
        if (error instanceof AppError) {
          logAnthropicModelProviderFailure(input, error, error.status);
          throw error;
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

        const safeError = safeProviderError(error);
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
