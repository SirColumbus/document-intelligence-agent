import {
  getOptionalSupabasePublicConfig,
  getOptionalSupabaseStorageConfig,
  isDatabaseConfigured,
  isSupabaseAuthConfigured,
  isSupabaseStorageConfigured,
  requireDatabaseUrl,
  requireSupabaseStorageConfig
} from "@/lib/env";

const originalDatabaseUrl = process.env.DATABASE_URL;
const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const originalSupabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const originalSupabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalSupabaseStorageBucket = process.env.SUPABASE_STORAGE_BUCKET;
const originalAnthropicApiKey = process.env.ANTHROPIC_API_KEY;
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

test("reports when Supabase storage is not configured", () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  expect(isSupabaseStorageConfigured()).toBe(false);
  expect(getOptionalSupabaseStorageConfig()).toBeNull();
  expect(() => requireSupabaseStorageConfig()).toThrow("Private file storage is not configured for this environment.");
});
