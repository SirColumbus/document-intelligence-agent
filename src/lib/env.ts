import { z } from "zod";
import { databaseNotConfigured, storageNotConfigured } from "@/lib/api-error";

// Schema contract: must match Prisma pgvector storage and vector search migrations.
export const DATABASE_EMBEDDING_VECTOR_DIMENSIONS = 1024;
export const MODEL_PROVIDER_IDS = ["anthropic", "glm"] as const;
export type ModelProviderId = (typeof MODEL_PROVIDER_IDS)[number];
export const EMBEDDING_PROVIDER_IDS = ["voyage", "jina"] as const;
export type EmbeddingProviderId = (typeof EMBEDDING_PROVIDER_IDS)[number];

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("documents"),
  ANTHROPIC_API_KEY: z.string().min(1),
  ANTHROPIC_MODEL: z.string().min(1).default("claude-haiku-4-5"),
  AWS_REGION: z.string().min(1).optional(),
  AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
  AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  INNGEST_EVENT_KEY: z.string().min(1),
  INNGEST_SIGNING_KEY: z.string().min(1)
});

export type AppEnv = z.infer<typeof envSchema>;

const supabaseStorageConfigSchema = z.object({
  url: z.string().url(),
  serviceRoleKey: z.string().min(1),
  bucket: z.string().min(1).default("documents")
});

export type SupabaseStorageConfig = z.infer<typeof supabaseStorageConfigSchema>;

const textractConfigSchema = z.object({
  region: z.string().min(1),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1)
});

export type TextractConfig = z.infer<typeof textractConfigSchema>;

const modelSpendCapSchema = z.coerce.number().positive().optional();

const anthropicModelConfigSchema = z.object({
  apiKey: z.string().min(1),
  model: z.string().min(1).default("claude-haiku-4-5"),
  maxUsdPerCall: modelSpendCapSchema
});

export type AnthropicModelConfig = z.infer<typeof anthropicModelConfigSchema>;

const glmModelConfigSchema = z.object({
  apiKey: z.string().min(1),
  model: z.string().min(1).default("glm-4.5-air"),
  endpoint: z.string().url().default("https://api.z.ai/api/paas/v4"),
  maxUsdPerCall: modelSpendCapSchema
});

export type GlmModelConfig = z.infer<typeof glmModelConfigSchema>;

export type ModelProviderConfig =
  | ({ provider: "anthropic" } & AnthropicModelConfig)
  | ({ provider: "glm" } & GlmModelConfig);

const voyageEmbeddingConfigSchema = z.object({
  apiKey: z.string().min(1),
  model: z.string().min(1),
  dimensions: z.coerce
    .number()
    .int()
    .refine((dimensions) => dimensions === DATABASE_EMBEDDING_VECTOR_DIMENSIONS, {
      message: `must match database vector dimension ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}`
    })
});

export type VoyageEmbeddingConfig = z.infer<typeof voyageEmbeddingConfigSchema>;

const jinaAiEmbeddingConfigSchema = z.object({
  apiKey: z.string().min(1),
  endpoint: z.string().url(),
  model: z.string().min(1).default("jina-embeddings-v3"),
  dimensions: z.coerce
    .number()
    .int()
    .refine((dimensions) => dimensions === DATABASE_EMBEDDING_VECTOR_DIMENSIONS, {
      message: `must match database vector dimension ${DATABASE_EMBEDDING_VECTOR_DIMENSIONS}`
    })
});

export type JinaAiEmbeddingConfig = z.infer<typeof jinaAiEmbeddingConfigSchema>;

export type EmbeddingProviderConfig =
  | ({ provider: "voyage" } & VoyageEmbeddingConfig)
  | ({ provider: "jina" } & JinaAiEmbeddingConfig);

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid environment configuration: ${missing}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

function getOptionalEnv(name: keyof NodeJS.ProcessEnv): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value : undefined;
}

const modelProviderIdSchema = z.enum(MODEL_PROVIDER_IDS);
const embeddingProviderIdSchema = z.enum(EMBEDDING_PROVIDER_IDS);

export function getModelProviderId(): ModelProviderId {
  const value = getOptionalEnv("MODEL_PROVIDER") ?? "anthropic";
  const parsed = modelProviderIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid model provider configuration: MODEL_PROVIDER must be one of ${MODEL_PROVIDER_IDS.join(", ")}.`);
  }

  return parsed.data;
}

export function getModelProviderIdForOperation(operation: string): ModelProviderId {
  const operationKey = `MODEL_PROVIDER_${operation.toUpperCase()}`;
  const value = getOptionalEnv(operationKey) ?? getModelProviderId();
  const parsed = modelProviderIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid model provider configuration: ${operationKey} must be one of ${MODEL_PROVIDER_IDS.join(", ")}.`);
  }

  return parsed.data;
}

export function getEmbeddingProviderId(): EmbeddingProviderId {
  const value = getOptionalEnv("EMBEDDING_PROVIDER") ?? "jina";
  const parsed = embeddingProviderIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid embedding provider configuration: EMBEDDING_PROVIDER must be one of ${EMBEDDING_PROVIDER_IDS.join(", ")}.`);
  }

  return parsed.data;
}

function getOptionalPublicEnv(name: "NEXT_PUBLIC_SUPABASE_URL" | "NEXT_PUBLIC_SUPABASE_ANON_KEY"): string | undefined {
  return getOptionalEnv(name);
}

export type SupabasePublicConfig = {
  url: string;
  anonKey: string;
};

const supabasePublicConfigSchema = z.object({
  url: z.string().url(),
  anonKey: z.string().min(1)
});

export function getOptionalSupabasePublicConfig(): SupabasePublicConfig | null {
  const url = getOptionalPublicEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = getOptionalPublicEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");

  if (!url || !anonKey) {
    return null;
  }

  const parsed = supabasePublicConfigSchema.safeParse({ url, anonKey });
  if (!parsed.success) {
    throw new Error("Invalid Supabase public environment configuration.");
  }

  return parsed.data;
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(getOptionalSupabasePublicConfig());
}

export function getOptionalTrustedAuthHeaderSecret(): string | undefined {
  return getOptionalEnv("SUPABASE_SERVICE_ROLE_KEY");
}

export function getOptionalDatabaseUrl(): string | undefined {
  return getOptionalEnv("DATABASE_URL");
}

export function isDatabaseConfigured(): boolean {
  return Boolean(getOptionalDatabaseUrl());
}

export function requireDatabaseUrl(): string {
  const databaseUrl = getOptionalDatabaseUrl();
  if (!databaseUrl) {
    throw databaseNotConfigured();
  }

  return databaseUrl;
}

export function getOptionalSupabaseStorageConfig(): SupabaseStorageConfig | null {
  const url = getOptionalPublicEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = getOptionalEnv("SUPABASE_SERVICE_ROLE_KEY");
  const bucket = getOptionalEnv("SUPABASE_STORAGE_BUCKET");

  if (!url || !serviceRoleKey) {
    return null;
  }

  const parsed = supabaseStorageConfigSchema.safeParse({ url, serviceRoleKey, bucket });
  if (!parsed.success) {
    throw new Error("Invalid Supabase storage environment configuration.");
  }

  return parsed.data;
}

export function isSupabaseStorageConfigured(): boolean {
  return Boolean(getOptionalSupabaseStorageConfig());
}

export function requireSupabaseStorageConfig(): SupabaseStorageConfig {
  const config = getOptionalSupabaseStorageConfig();
  if (!config) {
    throw storageNotConfigured();
  }

  return config;
}

export function getOptionalTextractConfig(): TextractConfig | null {
  const region = getOptionalEnv("AWS_REGION");
  const accessKeyId = getOptionalEnv("AWS_ACCESS_KEY_ID");
  const secretAccessKey = getOptionalEnv("AWS_SECRET_ACCESS_KEY");

  if (!region && !accessKeyId && !secretAccessKey) {
    return null;
  }

  const parsed = textractConfigSchema.safeParse({ region, accessKeyId, secretAccessKey });
  if (!parsed.success) {
    throw new Error("Invalid AWS Textract environment configuration.");
  }

  return parsed.data;
}

export function requireAnthropicModelConfig(): AnthropicModelConfig {
  const apiKey = getOptionalEnv("ANTHROPIC_API_KEY");
  const model = getOptionalEnv("ANTHROPIC_MODEL") ?? "claude-haiku-4-5";
  const maxUsdPerCall = getOptionalEnv("MODEL_MAX_USD_PER_CALL");

  const parsed = anthropicModelConfigSchema.safeParse({ apiKey, model, maxUsdPerCall });
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid Anthropic model environment configuration: ${missing}`);
  }

  return parsed.data;
}

export function requireGlmModelConfig(): GlmModelConfig {
  const apiKey = getOptionalEnv("GLM_API_KEY");
  const model = getOptionalEnv("GLM_MODEL") ?? "glm-4.7-flash";
  const endpoint = getOptionalEnv("GLM_API_BASE_URL") ?? "https://api.z.ai/api/paas/v4";
  const maxUsdPerCall = getOptionalEnv("MODEL_MAX_USD_PER_CALL");

  const parsed = glmModelConfigSchema.safeParse({ apiKey, model, endpoint, maxUsdPerCall });
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid GLM model environment configuration: ${missing}`);
  }

  return parsed.data;
}

export function requireModelProviderConfig(providerId: ModelProviderId = getModelProviderId()): ModelProviderConfig {
  if (providerId === "glm") {
    return {
      provider: "glm",
      ...requireGlmModelConfig()
    };
  }

  return {
    provider: "anthropic",
    ...requireAnthropicModelConfig()
  };
}

export function requireVoyageEmbeddingConfig(): VoyageEmbeddingConfig {
  const apiKey = getOptionalEnv("VOYAGE_API_KEY");
  const model = getOptionalEnv("VOYAGE_EMBEDDING_MODEL");
  const dimensions = getOptionalEnv("VOYAGE_EMBEDDING_DIMENSIONS");

  const parsed = voyageEmbeddingConfigSchema.safeParse({ apiKey, model, dimensions });
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid Voyage embedding environment configuration: ${missing}`);
  }

  return parsed.data;
}

export function requireJinaAiEmbeddingConfig(): JinaAiEmbeddingConfig {
  const apiKey = getOptionalEnv("JINA_API_KEY");
  const endpoint = getOptionalEnv("JINA_EMBEDDING_ENDPOINT") ?? "https://api.jina.ai/v1/embeddings";
  const model = getOptionalEnv("JINA_EMBEDDING_MODEL");
  const dimensions = getOptionalEnv("JINA_EMBEDDING_DIMENSIONS");

  const parsed = jinaAiEmbeddingConfigSchema.safeParse({ apiKey, endpoint, model, dimensions });
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid Jina AI embedding environment configuration: ${missing}`);
  }

  return parsed.data;
}

export function requireEmbeddingProviderConfig(providerId: EmbeddingProviderId = getEmbeddingProviderId()): EmbeddingProviderConfig {
  if (providerId === "voyage") {
    return {
      provider: "voyage",
      ...requireVoyageEmbeddingConfig()
    };
  }

  return {
    provider: "jina",
    ...requireJinaAiEmbeddingConfig()
  };
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}
