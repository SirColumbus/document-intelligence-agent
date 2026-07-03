import { z } from "zod";
import { databaseNotConfigured, storageNotConfigured } from "@/lib/api-error";

// Schema contract: must match Prisma pgvector storage and vector search migrations.
export const DATABASE_EMBEDDING_VECTOR_DIMENSIONS = 1024;
export const EMBEDDING_PROVIDER_IDS = ["voyage", "jina"] as const;
export type EmbeddingProviderId = (typeof EMBEDDING_PROVIDER_IDS)[number];

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("documents"),
  ANTHROPIC_API_KEY: z.string().min(1),
  ANTHROPIC_MODEL: z.string().min(1).default("claude-sonnet-4-6"),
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

const embeddingProviderIdSchema = z.enum(EMBEDDING_PROVIDER_IDS);

export function getEmbeddingProviderId(): EmbeddingProviderId {
  const value = getOptionalEnv("EMBEDDING_PROVIDER") ?? "voyage";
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
