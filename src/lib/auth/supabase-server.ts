import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { authNotConfigured, authProviderUnavailable, unauthorized } from "@/lib/api-error";
import { isSupabaseAuthUnavailableError } from "@/lib/auth/supabase-errors";
import { APP_AUTH_SESSION_COOKIE, SUPABASE_ACCESS_TOKEN_COOKIE } from "@/lib/auth/session-cookies";
import { verifyAppAuthSession, type AppAuthSessionUser } from "@/lib/auth/app-session";
import {
  TRUSTED_AUTH_USER_EMAIL_HEADER,
  TRUSTED_AUTH_USER_APP_METADATA_HEADER,
  TRUSTED_AUTH_USER_ID_HEADER,
  TRUSTED_AUTH_USER_NAME_HEADER,
  TRUSTED_AUTH_USER_SIGNED_AT_HEADER,
  TRUSTED_AUTH_USER_SIGNATURE_HEADER,
  verifyTrustedAuthUser,
  type TrustedAuthUser
} from "@/lib/auth/trusted-auth-headers";
import { getOptionalSupabasePublicConfig, getOptionalTrustedAuthHeaderSecret, type SupabasePublicConfig } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";

function createSupabaseAuthClient(config: SupabasePublicConfig): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

function readMetadataString(metadata: unknown, keys: string[]): string | undefined {
  if (!metadata || typeof metadata !== "object") {
    return undefined;
  }

  const record = metadata as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

function readMetadataRecord(metadata: unknown): Record<string, unknown> | undefined {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : undefined;
}

function throwAuthProviderUnavailable(error: unknown): never {
  logServerError("Supabase auth provider unavailable during current user lookup.", error);
  throw authProviderUnavailable();
}

function toTrustedAuthUser(user: User): TrustedAuthUser {
  const appMetadata = readMetadataRecord(user.app_metadata);

  return {
    id: user.id,
    email: user.email,
    name: readMetadataString(user.user_metadata, ["name", "full_name", "display_name"]),
    ...(appMetadata ? { app_metadata: appMetadata } : {}),
    user_metadata: user.user_metadata
  };
}

function appSessionUserToTrustedAuthUser(user: AppAuthSessionUser): TrustedAuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    ...(user.app_metadata ? { app_metadata: user.app_metadata } : {}),
    user_metadata: user.name ? { name: user.name } : undefined
  };
}

async function getForwardedAuthUser(): Promise<TrustedAuthUser | null> {
  const headerStore = await headers();
  const id = headerStore.get(TRUSTED_AUTH_USER_ID_HEADER);
  if (!id) {
    return null;
  }

  const email = headerStore.get(TRUSTED_AUTH_USER_EMAIL_HEADER) ?? undefined;
  const name = headerStore.get(TRUSTED_AUTH_USER_NAME_HEADER) ?? undefined;
  const appMetadataHeader = headerStore.get(TRUSTED_AUTH_USER_APP_METADATA_HEADER);
  const signature = headerStore.get(TRUSTED_AUTH_USER_SIGNATURE_HEADER);
  const signedAt = headerStore.get(TRUSTED_AUTH_USER_SIGNED_AT_HEADER);
  const signingSecret = getOptionalTrustedAuthHeaderSecret();
  if (!signature || !signedAt || !signingSecret) {
    return null;
  }

  let appMetadata: Record<string, unknown> | undefined;
  if (appMetadataHeader) {
    try {
      const parsedMetadata: unknown = JSON.parse(appMetadataHeader);
      appMetadata = readMetadataRecord(parsedMetadata);
      if (!appMetadata) {
        return null;
      }
    } catch {
      return null;
    }
  }

  const user = {
    id,
    email,
    name,
    app_metadata: appMetadata,
    user_metadata: name ? { name } : undefined
  };

  if (!(await verifyTrustedAuthUser(user, signature, signedAt, signingSecret))) {
    return null;
  }

  return user;
}

async function resolveCurrentUser(): Promise<TrustedAuthUser | null> {
  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return null;
  }

  const forwardedUser = await getForwardedAuthUser();
  if (forwardedUser) {
    return forwardedUser;
  }

  const cookieStore = await cookies();
  const signingSecret = getOptionalTrustedAuthHeaderSecret();
  const appSession = signingSecret ? cookieStore.get(APP_AUTH_SESSION_COOKIE)?.value : undefined;
  if (signingSecret && appSession) {
    const appSessionUser = await verifyAppAuthSession(appSession, signingSecret);
    if (appSessionUser) {
      return appSessionUserToTrustedAuthUser(appSessionUser);
    }
  }

  const accessToken = cookieStore.get(SUPABASE_ACCESS_TOKEN_COOKIE)?.value;
  if (!accessToken) {
    return null;
  }

  const client = createSupabaseAuthClient(config);
  const { data, error } = await client.auth.getUser(accessToken).catch((error: unknown) => {
    throwAuthProviderUnavailable(error);
  });
  if (isSupabaseAuthUnavailableError(error)) {
    throwAuthProviderUnavailable(error);
  }

  if (error || !data.user) {
    return null;
  }

  return toTrustedAuthUser(data.user);
}

export const getCurrentUser = cache(resolveCurrentUser);

export async function requireCurrentUser(): Promise<TrustedAuthUser> {
  if (!getOptionalSupabasePublicConfig()) {
    throw authNotConfigured();
  }

  const user = await getCurrentUser();
  if (!user) {
    throw unauthorized();
  }

  return user;
}
