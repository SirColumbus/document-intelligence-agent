import Anthropic from "@anthropic-ai/sdk";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { AppError } from "@/lib/api-error";
import { getEnv, getModelProviderIdForOperation, requireModelProviderConfig } from "@/lib/env";
import { logServerError, logServerInfo } from "@/lib/server/logger";
import { getPrisma } from "@/lib/server/prisma";
import {
  ANTHROPIC_MODEL_CONCURRENCY_LIMIT,
  createAnthropicMessage,
  getAnthropicMessageText,
  resetAnthropicModelCallStateForTests
} from "@/lib/services/model-call-service";

const mockMessagesCreate = jest.fn();
const queryRawMock = jest.fn();
const transactionMock = jest.fn();

jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    messages: {
      create: mockMessagesCreate
    }
  }))
}));

jest.mock("@/lib/env", () => ({
  getEnv: jest.fn(),
  getModelProviderIdForOperation: jest.fn(() => "anthropic"),
  requireAnthropicModelConfig: jest.fn(() => ({
    apiKey: "anthropic-key",
    model: "claude-sonnet-4-6",
    maxUsdPerCall: undefined
  })),
  requireModelProviderConfig: jest.fn(() => ({
    provider: "anthropic",
    apiKey: "anthropic-key",
    model: "claude-sonnet-4-6",
    maxUsdPerCall: undefined
  }))
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

const getEnvMock = getEnv as jest.MockedFunction<typeof getEnv>;
const getModelProviderIdForOperationMock = getModelProviderIdForOperation as jest.MockedFunction<typeof getModelProviderIdForOperation>;
const requireModelProviderConfigMock = requireModelProviderConfig as jest.MockedFunction<typeof requireModelProviderConfig>;
const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const anthropicMock = Anthropic as jest.MockedClass<typeof Anthropic>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const logServerInfoMock = logServerInfo as jest.MockedFunction<typeof logServerInfo>;

function claudeText(text: string): Message {
  return {
    id: "msg_123",
    container: null,
    content: [
      {
        type: "text",
        text,
        citations: null
      }
    ],
    model: "claude-sonnet-4-6",
    role: "assistant",
    stop_details: null,
    stop_reason: "end_turn",
    stop_sequence: null,
    type: "message",
    usage: {
      cache_creation: null,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      inference_geo: null,
      input_tokens: 1,
      output_tokens: 1,
      output_tokens_details: null,
      server_tool_use: null,
      service_tier: "standard"
    }
  } as Message;
}

function modelRequest(): Parameters<typeof createAnthropicMessage>[0] {
  return {
    operation: "structured_extraction",
    params: {
      model: "claude-sonnet-4-6",
      max_tokens: 64,
      temperature: 0,
      messages: [
        {
          role: "user",
          content: "Return JSON."
        }
      ]
    }
  };
}

function rateLimitError(retryAfter = "1"): Error & { status: number; headers: Headers; type: string } {
  return Object.assign(new Error("rate limited"), {
    status: 429,
    headers: new Headers({ "retry-after": retryAfter }),
    type: "rate_limit_error"
  });
}

function timeoutError(): Error & { type: string } {
  const error = Object.assign(new Error("request timed out"), {
    type: "timeout_error"
  });
  error.name = "APIConnectionTimeoutError";
  return error;
}

function deferredMessage(): { promise: Promise<Message>; resolve: (value: Message) => void } {
  let resolveMessage: (value: Message) => void = () => undefined;
  const promise = new Promise<Message>((resolve) => {
    resolveMessage = resolve;
  });

  return {
    promise,
    resolve: resolveMessage
  };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  jest.useRealTimers();
  resetAnthropicModelCallStateForTests();
  mockMessagesCreate.mockReset();
  queryRawMock.mockReset();
  queryRawMock.mockResolvedValue([{ acquired: true }]);
  transactionMock.mockReset();
  transactionMock.mockImplementation(async (callback: (transaction: { $queryRaw: typeof queryRawMock }) => Promise<unknown>) => (
    callback({ $queryRaw: queryRawMock })
  ));
  anthropicMock.mockClear();
  logServerErrorMock.mockReset();
  logServerInfoMock.mockReset();
  getPrismaMock.mockReset();
  getPrismaMock.mockReturnValue({
    $transaction: transactionMock
  } as unknown as ReturnType<typeof getPrisma>);
  getEnvMock.mockReset();
  getEnvMock.mockReturnValue({
    DATABASE_URL: "postgresql://user:pass@localhost:5432/app",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    SUPABASE_STORAGE_BUCKET: "documents",
    ANTHROPIC_API_KEY: "anthropic-key",
    ANTHROPIC_MODEL: "claude-sonnet-4-6",
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "aws-key",
    AWS_SECRET_ACCESS_KEY: "aws-secret",
    INNGEST_EVENT_KEY: "inngest-event",
    INNGEST_SIGNING_KEY: "inngest-signing"
  });
  getModelProviderIdForOperationMock.mockReset();
  getModelProviderIdForOperationMock.mockReturnValue("anthropic");
  requireModelProviderConfigMock.mockReset();
  requireModelProviderConfigMock.mockReturnValue({
    provider: "anthropic",
    apiKey: "anthropic-key",
    model: "claude-sonnet-4-6",
    maxUsdPerCall: undefined
  });
});

describe("model-call-service", () => {
  it("returns text from a successful Anthropic model call", async () => {
    mockMessagesCreate.mockResolvedValueOnce(claudeText("{\"ok\":true}"));

    const response = await createAnthropicMessage(modelRequest());

    expect(getAnthropicMessageText(response)).toBe("{\"ok\":true}");
    expect(mockMessagesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "claude-sonnet-4-6"
      }),
      expect.objectContaining({
        maxRetries: 0
      })
    );
    expect(getPrismaMock).not.toHaveBeenCalled();
    expect(transactionMock).not.toHaveBeenCalled();
    expect(queryRawMock).not.toHaveBeenCalled();
  });

  it("emits sanitized provider timing telemetry for successful calls", async () => {
    const onTelemetry = jest.fn();
    mockMessagesCreate.mockResolvedValueOnce(claudeText("{\"ok\":true}"));

    await expect(createAnthropicMessage({
      ...modelRequest(),
      onTelemetry
    })).resolves.toMatchObject({
      type: "message"
    });

    expect(onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      provider: "anthropic",
      operation: "structured_extraction",
      model: "claude-sonnet-4-6",
      slotWaitMs: expect.any(Number),
      cooldownWaitMs: expect.any(Number),
      providerLatencyMs: expect.any(Number),
      inputTokens: 1,
      outputTokens: 1,
      cacheCreationInputTokens: null,
      cacheReadInputTokens: null,
      estimatedCostUsd: 0.000018,
      retryCount: 0,
      status: "completed",
      providerStatus: null
    }));
    expect(JSON.stringify(onTelemetry.mock.calls)).not.toContain("Return JSON.");
  });

  it("emits sanitized failed provider timing telemetry for app-level provider errors", async () => {
    const onTelemetry = jest.fn();
    mockMessagesCreate.mockRejectedValueOnce(new AppError("Provider unavailable with raw details.", "PROCESSING_FAILED", 502));

    await expect(createAnthropicMessage({
      ...modelRequest(),
      onTelemetry
    })).rejects.toMatchObject({
      message: "Model provider request failed. Please retry document processing.",
      code: "PROCESSING_FAILED",
      status: 502
    } satisfies Partial<AppError>);

    expect(onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
      provider: "anthropic",
      operation: "structured_extraction",
      model: "claude-sonnet-4-6",
      providerLatencyMs: expect.any(Number),
      inputTokens: null,
      outputTokens: null,
      cacheCreationInputTokens: null,
      cacheReadInputTokens: null,
      estimatedCostUsd: null,
      retryCount: 0,
      status: "failed",
      providerStatus: 502
    }));
    expect(JSON.stringify(onTelemetry.mock.calls)).not.toContain("Provider unavailable with raw details.");
    expect(JSON.stringify(onTelemetry.mock.calls)).not.toContain("Return JSON.");
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Model provider request failed.",
      expect.objectContaining({
        message: "Model provider request failed. Please retry document processing."
      }),
      expect.objectContaining({
        provider: "anthropic",
        operation: "structured_extraction",
        status: 502
      })
    );
    expect(JSON.stringify(logServerErrorMock.mock.calls)).not.toContain("Provider unavailable with raw details.");
  });

  it("retries rate limits after provider cooldown without logging prompts", async () => {
    jest.useFakeTimers();
    mockMessagesCreate
      .mockRejectedValueOnce(rateLimitError("1"))
      .mockResolvedValueOnce(claudeText("{\"ok\":true}"));

    try {
      const resultPromise = createAnthropicMessage(modelRequest());
      await flushPromises();

      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(999);
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(1);
      await expect(resultPromise).resolves.toMatchObject({
        type: "message"
      });
      expect(mockMessagesCreate).toHaveBeenCalledTimes(2);
      expect(logServerInfoMock).toHaveBeenCalledWith(
        "Model provider returned a retryable failure; retrying after delay.",
        expect.objectContaining({
          provider: "anthropic",
          operation: "structured_extraction",
          status: 429,
          retryAfterMs: 1_000
        })
      );
      const loggedContext = logServerInfoMock.mock.calls[0]?.[1] ?? {};
      expect(Object.keys(loggedContext)).not.toEqual(expect.arrayContaining([
        "prompt",
        "content",
        "messages",
        "response",
        "rawText"
      ]));
    } finally {
      jest.useRealTimers();
    }
  });

  it("fails safely after the rate-limit retry budget is exhausted", async () => {
    jest.useFakeTimers();
    mockMessagesCreate.mockRejectedValue(rateLimitError("1"));

    try {
      const resultPromise = expect(createAnthropicMessage(modelRequest())).rejects.toMatchObject({
        message: "Model provider is rate-limited. Please retry document processing.",
        code: "PROCESSING_FAILED",
        status: 503
      } satisfies Partial<AppError>);

      for (let index = 0; index < 3; index += 1) {
        await flushPromises();
        await jest.advanceTimersByTimeAsync(1_000);
      }

      await resultPromise;
      expect(mockMessagesCreate).toHaveBeenCalledTimes(4);
      expect(logServerErrorMock).toHaveBeenCalledWith(
        "Model provider request failed.",
        expect.objectContaining({
          message: "Model provider is rate-limited. Please retry document processing."
        }),
        expect.objectContaining({
          provider: "anthropic",
          operation: "structured_extraction",
          status: 429
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("shares rate-limit cooldown with parallel Anthropic calls", async () => {
    jest.useFakeTimers();
    mockMessagesCreate
      .mockRejectedValueOnce(rateLimitError("1"))
      .mockResolvedValue(claudeText("{\"ok\":true}"));

    try {
      const firstResultPromise = createAnthropicMessage(modelRequest());
      await flushPromises();
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
      while (logServerInfoMock.mock.calls.length === 0) {
        await flushPromises();
      }

      const secondResultPromise = createAnthropicMessage(modelRequest());
      await flushPromises();
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(999);
      expect(mockMessagesCreate).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(1);

      await expect(Promise.all([firstResultPromise, secondResultPromise])).resolves.toHaveLength(2);
      expect(mockMessagesCreate).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it("maps timeout failures to a safe user-facing error", async () => {
    mockMessagesCreate.mockRejectedValueOnce(timeoutError());

    await expect(createAnthropicMessage(modelRequest())).rejects.toMatchObject({
      message: "Model provider timed out. Please retry document processing.",
      code: "PROCESSING_FAILED",
      status: 504
    } satisfies Partial<AppError>);
    expect(logServerErrorMock).toHaveBeenCalledWith(
      "Model provider request failed.",
      expect.objectContaining({
        message: "Model provider timed out. Please retry document processing."
      }),
      expect.objectContaining({
        provider: "anthropic",
        operation: "structured_extraction"
      })
    );
  });

  it("keeps concurrent Anthropic calls within the in-code provider budget", async () => {
    const deferredCalls: Array<ReturnType<typeof deferredMessage>> = [];
    let activeCalls = 0;
    let maxActiveCalls = 0;
    mockMessagesCreate.mockImplementation(() => {
      activeCalls += 1;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      const deferred = deferredMessage();
      deferredCalls.push(deferred);
      return deferred.promise.then((response) => {
        activeCalls -= 1;
        return response;
      });
    });

    const callCount = ANTHROPIC_MODEL_CONCURRENCY_LIMIT + 2;
    const results = Array.from({ length: callCount }, () => createAnthropicMessage(modelRequest()));

    await flushPromises();
    expect(deferredCalls).toHaveLength(ANTHROPIC_MODEL_CONCURRENCY_LIMIT);

    for (let index = 0; index < callCount; index += 1) {
      deferredCalls[index]?.resolve(claudeText(`{"index":${index}}`));
      await expect(results[index]).resolves.toMatchObject({
        type: "message"
      });
      await flushPromises();
      expect(maxActiveCalls).toBeLessThanOrEqual(ANTHROPIC_MODEL_CONCURRENCY_LIMIT);
      expect(deferredCalls).toHaveLength(Math.min(callCount, index + 1 + ANTHROPIC_MODEL_CONCURRENCY_LIMIT));
    }

    await expect(Promise.all(results)).resolves.toHaveLength(callCount);
    expect(maxActiveCalls).toBe(ANTHROPIC_MODEL_CONCURRENCY_LIMIT);
    expect(mockMessagesCreate).toHaveBeenCalledTimes(callCount);
  });

  it("does not convert successful malformed model text before validators see it", async () => {
    mockMessagesCreate.mockResolvedValueOnce(claudeText("not json"));

    await expect(createAnthropicMessage(modelRequest())).resolves.toMatchObject({
      content: [
        expect.objectContaining({
          text: "not json"
        })
      ]
    });
    expect(logServerErrorMock).not.toHaveBeenCalled();
  });

  it("routes configured operations to GLM through the OpenAI-compatible API", async () => {
    const onTelemetry = jest.fn();
    getModelProviderIdForOperationMock.mockReturnValue("glm");
    requireModelProviderConfigMock.mockReturnValue({
      provider: "glm",
      apiKey: "glm-key",
      model: "glm-4.7-flash",
      endpoint: "https://api.z.ai/api/paas/v4",
      maxUsdPerCall: 0.01
    });
    const globalWithFetch = global as typeof globalThis & { fetch?: typeof fetch };
    const originalFetch = globalWithFetch.fetch;
    const fetchMock = jest.fn();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
      model: "glm-4.7-flash",
      choices: [
        {
          message: {
            content: "{\"ok\":true}"
          },
          finish_reason: "stop"
        }
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        prompt_tokens_details: {
          cached_tokens: 2
        },
        total_tokens: 15
      }
      })
    } satisfies Pick<Response, "ok" | "status" | "headers" | "json">);
    globalWithFetch.fetch = fetchMock as unknown as typeof fetch;

    try {
      const response = await createAnthropicMessage({
        ...modelRequest(),
        operation: "document_type_detection",
        onTelemetry,
        params: {
          ...modelRequest().params,
          model: "glm-4.7-flash"
        }
      });

      expect(getAnthropicMessageText(response)).toBe("{\"ok\":true}");
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.z.ai/api/paas/v4/chat/completions",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            authorization: "Bearer glm-key"
          })
        })
      );
      const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
      const body = typeof requestInit?.body === "string" ? JSON.parse(requestInit.body) as Record<string, unknown> : {};
      expect(body).toMatchObject({
        model: "glm-4.7-flash",
        stream: false,
        do_sample: false,
        response_format: {
          type: "json_object"
        },
        thinking: {
          type: "disabled"
        }
      });
      expect(onTelemetry).toHaveBeenCalledWith(expect.objectContaining({
        provider: "glm",
        operation: "document_type_detection",
        model: "glm-4.7-flash",
        inputTokens: 10,
        outputTokens: 5,
        cacheReadInputTokens: 2,
        estimatedCostUsd: 0,
        status: "completed"
      }));
      expect(mockMessagesCreate).not.toHaveBeenCalled();
    } finally {
      if (originalFetch) {
        globalWithFetch.fetch = originalFetch;
      } else {
        Reflect.deleteProperty(globalWithFetch, "fetch");
      }
    }
  });

  it("blocks configured over-budget calls before contacting the provider", async () => {
    requireModelProviderConfigMock.mockReturnValue({
      provider: "anthropic",
      apiKey: "anthropic-key",
      model: "claude-sonnet-4-6",
      maxUsdPerCall: 0.000001
    });

    await expect(createAnthropicMessage(modelRequest())).rejects.toMatchObject({
      message: "Model provider call blocked by configured spend cap.",
      code: "PROCESSING_FAILED",
      status: 402
    } satisfies Partial<AppError>);

    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(logServerErrorMock).not.toHaveBeenCalled();
  });
});
