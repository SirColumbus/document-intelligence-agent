import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { authNotConfigured, unauthorized } from "@/lib/api-error";
import { SUPABASE_ACCESS_TOKEN_COOKIE } from "@/lib/auth/session-cookies";
import { getOptionalSupabasePublicConfig, type SupabasePublicConfig } from "@/lib/env";

function createSupabaseAuthClient(config: SupabasePublicConfig): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

export async function getCurrentUser(): Promise<User | null> {
  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return null;
  }

  const cookieStore = await cookies();
  const accessToken = cookieStore.get(SUPABASE_ACCESS_TOKEN_COOKIE)?.value;
  if (!accessToken) {
    return null;
  }

  const client = createSupabaseAuthClient(config);
  const { data, error } = await client.auth.getUser(accessToken);
  if (error || !data.user) {
    return null;
  }

  return data.user;
}

export async function requireCurrentUser(): Promise<User> {
  if (!getOptionalSupabasePublicConfig()) {
    throw authNotConfigured();
  }

  const user = await getCurrentUser();
  if (!user) {
    throw unauthorized();
  }

  return user;
}
