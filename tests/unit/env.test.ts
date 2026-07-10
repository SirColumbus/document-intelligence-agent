import {
  DATABASE_EMBEDDING_VECTOR_DIMENSIONS,
  getEmbeddingProviderId,
  getModelProviderId,
  getModelProviderIdForOperation,
  getOptionalSupabasePublicConfig,
  getOptionalSupabaseStorageConfig,
  getOptionalTextractConfig,
  isDatabaseConfigured,
  isSupabaseAuthConfigured,
  isSupabaseStorageConfigured,
  requireAnthropicModelConfig,
  requireEmbeddingProviderConfig,
  requireGlmModelConfig,
  requireJinaAiEmbeddingConfig,
  requireVoyageEmbeddingConfig,
  requireModelProviderConfig,
  requireDatabaseUrl,
  requireSupabaseStorageConfig
} from "@/lib/env";

const originalDatabaseUrl = process.env.DATABASE_URL;
const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const originalSupabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const originalSupabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalSupabaseStorageBucket = process.env.SUPABASE_STORAGE_BUCKET;
const originalAnthropicApiKey = process.env.ANTHROPIC_API_KEY;
const originalAnthropicModel = process.env.ANTHROPIC_MODEL;
const originalModelProvider = process.env.MODEL_PROVIDER;
const originalDocumentTypeDetectionProvider = process.env.MODEL_PROVIDER_DOCUMENT_TYPE_DETECTION;
const originalStructuredExtractionProvider = process.env.MODEL_PROVIDER_STRUCTURED_EXTRACTION;
const originalModelMaxUsdPerCall = process.env.MODEL_MAX_USD_PER_CALL;
const originalGlmApiKey = process.env.GLM_API_KEY;
const originalGlmModel = process.env.GLM_MODEL;
const originalGlmApiBaseUrl = process.env.GLM_API_BASE_URL;
const originalEmbeddingProvider = process.env.EMBEDDING_PROVIDER;
const originalVoyageApiKey = process.env.VOYAGE_API_KEY;
const originalVoyageEmbeddingModel = process.env.VOYAGE_EMBEDDING_MODEL;
const originalVoyageEmbeddingDimensions = process.env.VOYAGE_EMBEDDING_DIMENSIONS;
const originalJinaApiKey = process.env.JINA_API_KEY;
const originalJinaEmbeddingEndpoint = process.env.JINA_EMBEDDING_ENDPOINT;
const originalJinaEmbeddingModel = process.env.JINA_EMBEDDING_MODEL;
const originalJinaEmbeddingDimensions = process.env.JINA_EMBEDDING_DIMENSIONS;
const originalAwsRegion = process.env.AWS_REGION;
const originalAwsAccessKeyId = process.env.AWS_ACCESS_KEY_ID;
const originalAwsSecretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
const originalInngestEventKey = process.env.INNGEST_EVENT_KEY;
const originalInngestSigningKey = process.env.INNGEST_SIGNING_KEY;

afterEach(() => {
  if (typeof originalDatabaseUrl === "string") {
    process.env.DATABASE_URL = originalDatabaseUrl;
  } else {
    delete process.env.DATABASE_URL;
  }

  if (typeof originalSupabaseUrl === "string") {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
  } else {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  }

  if (typeof originalSupabaseAnonKey === "string") {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalSupabaseAnonKey;
  } else {
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  }

  if (typeof originalSupabaseServiceRoleKey === "string") {
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalSupabaseServiceRoleKey;
  } else {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }

  if (typeof originalSupabaseStorageBucket === "string") {
    process.env.SUPABASE_STORAGE_BUCKET = originalSupabaseStorageBucket;
  } else {
    delete process.env.SUPABASE_STORAGE_BUCKET;
  }

  if (typeof originalAnthropicApiKey === "string") {
    process.env.ANTHROPIC_API_KEY = originalAnthropicApiKey;
  } else {
    delete process.env.ANTHROPIC_API_KEY;
  }

  if (typeof originalAnthropicModel === "string") {
    process.env.ANTHROPIC_MODEL = originalAnthropicModel;
  } else {
    delete process.env.ANTHROPIC_MODEL;
  }

  if (typeof originalModelProvider === "string") {
    process.env.MODEL_PROVIDER = originalModelProvider;
  } else {
    delete process.env.MODEL_PROVIDER;
  }

  if (typeof originalDocumentTypeDetectionProvider === "string") {
    process.env.MODEL_PROVIDER_DOCUMENT_TYPE_DETECTION = originalDocumentTypeDetectionProvider;
  } else {
    delete process.env.MODEL_PROVIDER_DOCUMENT_TYPE_DETECTION;
  }

  if (typeof originalStructuredExtractionProvider === "string") {
    process.env.MODEL_PROVIDER_STRUCTURED_EXTRACTION = originalStructuredExtractionProvider;
  } else {
    delete process.env.MODEL_PROVIDER_STRUCTURED_EXTRACTION;
  }

  if (typeof originalModelMaxUsdPerCall === "string") {
    process.env.MODEL_MAX_USD_PER_CALL = originalModelMaxUsdPerCall;
  } else {
    delete process.env.MODEL_MAX_USD_PER_CALL;
  }

  if (typeof originalGlmApiKey === "string") {
    process.env.GLM_API_KEY = originalGlmApiKey;
  } else {
    delete process.env.GLM_API_KEY;
  }

  if (typeof originalGlmModel === "string") {
    process.env.GLM_MODEL = originalGlmModel;
  } else {
    delete process.env.GLM_MODEL;
  }

  if (typeof originalGlmApiBaseUrl === "string") {
    process.env.GLM_API_BASE_URL = originalGlmApiBaseUrl;
  } else {
    delete process.env.GLM_API_BASE_URL;
  }

  if (typeof originalEmbeddingProvider === "string") {
    process.env.EMBEDDING_PROVIDER = originalEmbeddingProvider;
  } else {
    delete process.env.EMBEDDING_PROVIDER;
  }

  if (typeof originalVoyageApiKey === "string") {
    process.env.VOYAGE_API_KEY = originalVoyageApiKey;
  } else {
    delete process.env.VOYAGE_API_KEY;
  }

  if (typeof originalVoyageEmbeddingModel === "string") {
    process.env.VOYAGE_EMBEDDING_MODEL = originalVoyageEmbeddingModel;
  } else {
    delete process.env.VOYAGE_EMBEDDING_MODEL;
  }

  if (typeof originalVoyageEmbeddingDimensions === "string") {
    process.env.VOYAGE_EMBEDDING_DIMENSIONS = originalVoyageEmbeddingDimensions;
  } else {
    delete process.env.VOYAGE_EMBEDDING_DIMENSIONS;
  }

  if (typeof originalJinaApiKey === "string") {
    process.env.JINA_API_KEY = originalJinaApiKey;
  } else {
    delete process.env.JINA_API_KEY;
  }

  if (typeof originalJinaEmbeddingEndpoint === "string") {
    process.env.JINA_EMBEDDING_ENDPOINT = originalJinaEmbeddingEndpoint;
  } else {
    delete process.env.JINA_EMBEDDING_ENDPOINT;
  }

  if (typeof originalJinaEmbeddingModel === "string") {
    process.env.JINA_EMBEDDING_MODEL = originalJinaEmbeddingModel;
  } else {
    delete process.env.JINA_EMBEDDING_MODEL;
  }

  if (typeof originalJinaEmbeddingDimensions === "string") {
    process.env.JINA_EMBEDDING_DIMENSIONS = originalJinaEmbeddingDimensions;
  } else {
    delete process.env.JINA_EMBEDDING_DIMENSIONS;
  }

  if (typeof originalAwsRegion === "string") {
    process.env.AWS_REGION = originalAwsRegion;
  } else {
    delete process.env.AWS_REGION;
  }

  if (typeof originalAwsAccessKeyId === "string") {
    process.env.AWS_ACCESS_KEY_ID = originalAwsAccessKeyId;
  } else {
    delete process.env.AWS_ACCESS_KEY_ID;
  }

  if (typeof originalAwsSecretAccessKey === "string") {
    process.env.AWS_SECRET_ACCESS_KEY = originalAwsSecretAccessKey;
  } else {
    delete process.env.AWS_SECRET_ACCESS_KEY;
  }

  if (typeof originalInngestEventKey === "string") {
    process.env.INNGEST_EVENT_KEY = originalInngestEventKey;
  } else {
    delete process.env.INNGEST_EVENT_KEY;
  }

  if (typeof originalInngestSigningKey === "string") {
    process.env.INNGEST_SIGNING_KEY = originalInngestSigningKey;
  } else {
    delete process.env.INNGEST_SIGNING_KEY;
  }
});

test("reports when the database is not configured", () => {
  delete process.env.DATABASE_URL;

  expect(isDatabaseConfigured()).toBe(false);
  expect(() => requireDatabaseUrl()).toThrow("Database access is not configured for this environment.");
});

test("returns the configured database url", () => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";

  expect(isDatabaseConfigured()).toBe(true);
  expect(requireDatabaseUrl()).toBe("postgresql://user:pass@localhost:5432/app");
});

test("reports when Supabase auth is not configured", () => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  expect(isSupabaseAuthConfigured()).toBe(false);
  expect(getOptionalSupabasePublicConfig()).toBeNull();
});

test("rejects invalid Supabase public configuration", () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "not-a-url";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";

  expect(() => getOptionalSupabasePublicConfig()).toThrow("Invalid Supabase public environment configuration.");
});

test("returns storage config without requiring processing provider keys", () => {
  delete process.env.DATABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AWS_REGION;
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.INNGEST_EVENT_KEY;
  delete process.env.INNGEST_SIGNING_KEY;

  expect(isSupabaseStorageConfigured()).toBe(true);
  expect(requireSupabaseStorageConfig()).toEqual({
    url: "https://example.supabase.co",
    serviceRoleKey: "service-role-key",
    bucket: "documents"
  });
});

test("returns null when AWS Textract is not configured", () => {
  delete process.env.AWS_REGION;
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;

  expect(getOptionalTextractConfig()).toBeNull();
});

test("returns AWS Textract config only when all required values are present", () => {
  process.env.AWS_REGION = "us-east-1";
  process.env.AWS_ACCESS_KEY_ID = "access-key";
  process.env.AWS_SECRET_ACCESS_KEY = "secret-key";

  expect(getOptionalTextractConfig()).toEqual({
    region: "us-east-1",
    accessKeyId: "access-key",
    secretAccessKey: "secret-key"
  });
});

test("rejects partial AWS Textract configuration", () => {
  process.env.AWS_REGION = "us-east-1";
  process.env.AWS_ACCESS_KEY_ID = "access-key";
  delete process.env.AWS_SECRET_ACCESS_KEY;

  expect(() => getOptionalTextractConfig()).toThrow("Invalid AWS Textract environment configuration.");
});

test("defaults model calls to Anthropic unless an operation override is configured", () => {
  delete process.env.MODEL_PROVIDER;
  delete process.env.MODEL_PROVIDER_DOCUMENT_TYPE_DETECTION;

  expect(getModelProviderId()).toBe("anthropic");
  expect(getModelProviderIdForOperation("document_type_detection")).toBe("anthropic");

  process.env.MODEL_PROVIDER_DOCUMENT_TYPE_DETECTION = "glm";

  expect(getModelProviderIdForOperation("document_type_detection")).toBe("glm");
  expect(getModelProviderIdForOperation("structured_extraction")).toBe("anthropic");
});

test("rejects unsupported model provider selectors", () => {
  process.env.MODEL_PROVIDER = "unapproved-provider";

  expect(() => getModelProviderId()).toThrow("Invalid model provider configuration");
});

test("returns Anthropic model config with an optional spend cap", () => {
  process.env.ANTHROPIC_API_KEY = "anthropic-key";
  process.env.ANTHROPIC_MODEL = "claude-sonnet-4-6";
  process.env.MODEL_MAX_USD_PER_CALL = "0.025";

  expect(requireAnthropicModelConfig()).toEqual({
    apiKey: "anthropic-key",
    model: "claude-sonnet-4-6",
    maxUsdPerCall: 0.025
  });
});

test("returns GLM model config with the free flash model by default", () => {
  process.env.GLM_API_KEY = "glm-key";
  delete process.env.GLM_MODEL;
  delete process.env.GLM_API_BASE_URL;

  expect(requireGlmModelConfig()).toEqual({
    apiKey: "glm-key",
    model: "glm-4.7-flash",
    endpoint: "https://api.z.ai/api/paas/v4",
    maxUsdPerCall: undefined
  });
});

test("returns selected model provider config", () => {
  process.env.MODEL_PROVIDER = "glm";
  process.env.GLM_API_KEY = "glm-key";
  process.env.GLM_MODEL = "glm-4.7-flash";

  expect(requireModelProviderConfig()).toEqual({
    provider: "glm",
    apiKey: "glm-key",
    model: "glm-4.7-flash",
    endpoint: "https://api.z.ai/api/paas/v4",
    maxUsdPerCall: undefined
  });
});

test("returns Voyage embedding config when all embedding values are present", () => {
  process.env.VOYAGE_API_KEY = "voyage-key";
  process.env.VOYAGE_EMBEDDING_MODEL = "voyage-4-lite";
  process.env.VOYAGE_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);

  expect(requireVoyageEmbeddingConfig()).toEqual({
    apiKey: "voyage-key",
    model: "voyage-4-lite",
    dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS
  });
});

test("defaults to Jina as the production embedding provider", () => {
  delete process.env.EMBEDDING_PROVIDER;
  process.env.JINA_API_KEY = "jina-key";
  process.env.JINA_EMBEDDING_ENDPOINT = "https://api.jina.ai/v1/embeddings";
  process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
  process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);

  expect(getEmbeddingProviderId()).toBe("jina");
  expect(requireEmbeddingProviderConfig()).toEqual({
    provider: "jina",
    apiKey: "jina-key",
    endpoint: "https://api.jina.ai/v1/embeddings",
    model: "jina-embeddings-v3",
    dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS
  });
});

test("rejects unsupported embedding provider selectors", () => {
  process.env.EMBEDDING_PROVIDER = "unapproved-provider";

  expect(() => getEmbeddingProviderId()).toThrow("Invalid embedding provider configuration");
});

test("rejects missing Voyage embedding configuration with a clean error", () => {
  delete process.env.VOYAGE_API_KEY;
  process.env.VOYAGE_EMBEDDING_MODEL = "voyage-4-lite";
  process.env.VOYAGE_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);

  expect(() => requireVoyageEmbeddingConfig()).toThrow("Invalid Voyage embedding environment configuration: apiKey");
});

test("rejects Voyage embedding dimensions that do not match pgvector storage", () => {
  process.env.VOYAGE_API_KEY = "voyage-key";
  process.env.VOYAGE_EMBEDDING_MODEL = "voyage-4-lite";
  process.env.VOYAGE_EMBEDDING_DIMENSIONS = "1536";

  expect(() => requireVoyageEmbeddingConfig()).toThrow("Invalid Voyage embedding environment configuration: dimensions");
});

test("returns Jina AI embedding config when provider B is selected", () => {
  process.env.EMBEDDING_PROVIDER = "jina";
  process.env.JINA_API_KEY = "jina-key";
  process.env.JINA_EMBEDDING_ENDPOINT = "https://api.jina.ai/v1/embeddings";
  process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
  process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);

  expect(requireJinaAiEmbeddingConfig()).toEqual({
    apiKey: "jina-key",
    endpoint: "https://api.jina.ai/v1/embeddings",
    model: "jina-embeddings-v3",
    dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS
  });
  expect(requireEmbeddingProviderConfig()).toEqual({
    provider: "jina",
    apiKey: "jina-key",
    endpoint: "https://api.jina.ai/v1/embeddings",
    model: "jina-embeddings-v3",
    dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS
  });
});

test("uses the public Jina API endpoint by default when provider B is selected", () => {
  process.env.EMBEDDING_PROVIDER = "jina";
  process.env.JINA_API_KEY = "jina-key";
  delete process.env.JINA_EMBEDDING_ENDPOINT;
  process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
  process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);

  expect(requireEmbeddingProviderConfig()).toEqual({
    provider: "jina",
    apiKey: "jina-key",
    endpoint: "https://api.jina.ai/v1/embeddings",
    model: "jina-embeddings-v3",
    dimensions: DATABASE_EMBEDDING_VECTOR_DIMENSIONS
  });
});

test("rejects missing Jina API key configuration", () => {
  process.env.EMBEDDING_PROVIDER = "jina";
  delete process.env.JINA_API_KEY;
  process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
  process.env.JINA_EMBEDDING_DIMENSIONS = String(DATABASE_EMBEDDING_VECTOR_DIMENSIONS);

  expect(() => requireEmbeddingProviderConfig()).toThrow("Invalid Jina AI embedding environment configuration: apiKey");
});

test("rejects Jina AI dimensions that do not match pgvector storage", () => {
  process.env.JINA_API_KEY = "jina-key";
  process.env.JINA_EMBEDDING_MODEL = "jina-embeddings-v3";
  process.env.JINA_EMBEDDING_DIMENSIONS = "1536";

  expect(() => requireJinaAiEmbeddingConfig()).toThrow("Invalid Jina AI embedding environment configuration: dimensions");
});

test("reports when Supabase storage is not configured", () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  expect(isSupabaseStorageConfigured()).toBe(false);
  expect(getOptionalSupabaseStorageConfig()).toBeNull();
  expect(() => requireSupabaseStorageConfig()).toThrow("Private file storage is not configured for this environment.");
});
