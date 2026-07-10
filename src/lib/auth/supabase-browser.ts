"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SupabasePublicConfig } from "@/lib/env";

const SUPABASE_AUTH_STORAGE_KEY = "dia-supabase-auth";

type SupabaseBrowserClientCache = {
  anonKey: string;
  client: SupabaseClient;
  url: string;
};

const globalForSupabase = globalThis as typeof globalThis & {
  __diaSupabaseBrowserClient?: SupabaseBrowserClientCache;
};

export function createSupabaseBrowserClient(config: SupabasePublicConfig): SupabaseClient {
  if (
    globalForSupabase.__diaSupabaseBrowserClient?.url === config.url &&
    globalForSupabase.__diaSupabaseBrowserClient.anonKey === config.anonKey
  ) {
    return globalForSupabase.__diaSupabaseBrowserClient.client;
  }

  const client = createClient(config.url, config.anonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: true,
      persistSession: true,
      storageKey: SUPABASE_AUTH_STORAGE_KEY
    }
  });

  globalForSupabase.__diaSupabaseBrowserClient = {
    anonKey: config.anonKey,
    client,
    url: config.url
  };

  return client;
}
