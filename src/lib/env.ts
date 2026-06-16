import { z } from "zod";
import { databaseNotConfigured, storageNotConfigured } from "@/lib/api-error";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("documents"),
  ANTHROPIC_API_KEY: z.string().min(1),
  ANTHROPIC_MODEL: z.string().min(1).default("claude-sonnet-4-20250514"),
  AWS_REGION: z.string().min(1),
  AWS_ACCESS_KEY_ID: z.string().min(1),
  AWS_SECRET_ACCESS_KEY: z.string().min(1),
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

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}
