import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  APP_AUTH_SESSION_COOKIE,
  getAppAuthSessionCookieOptions,
  getAccessTokenCookieOptions,
  getExpiredAuthCookieOptions,
  getRefreshTokenCookieOptions,
  SUPABASE_ACCESS_TOKEN_COOKIE,
  SUPABASE_REFRESH_TOKEN_COOKIE
} from "@/lib/auth/session-cookies";
import { signAppAuthSession, type AppAuthSessionUser } from "@/lib/auth/app-session";
import { isSupabaseAuthNonRetryableNetworkError, isSupabaseAuthUnavailableError } from "@/lib/auth/supabase-errors";
import { AppError, authNotConfigured, authProviderUnavailable, badRequest, toApiError, unauthorized } from "@/lib/api-error";
import { getOptionalSupabasePublicConfig, getOptionalTrustedAuthHeaderSecret } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";

export const dynamic = "force-dynamic";

type SupabaseSessionSyncUser = {
  id: string;
  email?: string;
  app_metadata?: unknown;
  user_metadata?: unknown;
};
type SupabaseGetUserResult = {
  data: {
    user: SupabaseSessionSyncUser | null;
  };
  error: unknown;
};
type SupabaseAuthClient = {
  auth: {
    getUser: (accessToken: string) => Promise<SupabaseGetUserResult>;
  };
};

const SESSION_SYNC_MAX_AUTH_ATTEMPTS = 3;
const SESSION_SYNC_RETRY_DELAYS_MS = [0, 100] as const;

const sessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.number().int().positive().max(60 * 60 * 24)
});

async function readSessionPayload(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw badRequest("Invalid auth session payload.");
  }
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

function toAppAuthSessionUser(user: { id: string; email?: string; app_metadata?: unknown; user_metadata?: unknown }): AppAuthSessionUser {
  return {
    id: user.id,
    email: user.email,
    name: readMetadataString(user.user_metadata, ["name", "full_name", "display_name"]),
    app_metadata: readMetadataRecord(user.app_metadata)
  };
}

function waitForRetry(delayMs: number): Promise<void> {
  if (delayMs <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

async function getSupabaseUserForSessionSync(
  client: SupabaseAuthClient,
  accessToken: string
): Promise<SupabaseGetUserResult> {
  let unavailableError: unknown = null;

  for (let attempt = 0; attempt < SESSION_SYNC_MAX_AUTH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      await waitForRetry(SESSION_SYNC_RETRY_DELAYS_MS[attempt - 1] ?? 0);
    }

    try {
      const result = await client.auth.getUser(accessToken);
      if (!isSupabaseAuthUnavailableError(result.error)) {
        return result;
      }

      unavailableError = result.error;
      if (isSupabaseAuthNonRetryableNetworkError(result.error)) {
        break;
      }
    } catch (error) {
      unavailableError = error;
      if (isSupabaseAuthNonRetryableNetworkError(error)) {
        break;
      }
    }
  }

  logServerError("Supabase auth provider unavailable during session sync.", unavailableError);
  throw authProviderUnavailable();
}

export async function POST(request: Request): Promise<NextResponse<{ ok: true } | ReturnType<typeof toApiError>["body"]>> {
  try {
    const config = getOptionalSupabasePublicConfig();
    if (!config) {
      throw authNotConfigured();
    }

    const parsed = sessionSchema.safeParse(await readSessionPayload(request));
    if (!parsed.success) {
      throw badRequest("Invalid auth session payload.");
    }

    const client = createClient(config.url, config.anonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    });

    const { data, error } = await getSupabaseUserForSessionSync(client, parsed.data.accessToken);
    if (error || !data.user) {
      throw unauthorized();
    }

    const cookieStore = await cookies();
    cookieStore.set(SUPABASE_ACCESS_TOKEN_COOKIE, parsed.data.accessToken, getAccessTokenCookieOptions(parsed.data.expiresIn));
    cookieStore.set(SUPABASE_REFRESH_TOKEN_COOKIE, parsed.data.refreshToken, getRefreshTokenCookieOptions());
    const signingSecret = getOptionalTrustedAuthHeaderSecret();
    if (signingSecret) {
      cookieStore.set(
        APP_AUTH_SESSION_COOKIE,
        await signAppAuthSession(toAppAuthSessionUser(data.user), signingSecret, parsed.data.expiresIn),
        getAppAuthSessionCookieOptions(parsed.data.expiresIn)
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (!(error instanceof AppError)) {
      logServerError("Auth session sync failed.", error);
    }

    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}

export async function DELETE(): Promise<NextResponse<{ ok: true }>> {
  const cookieStore = await cookies();
  cookieStore.set(SUPABASE_ACCESS_TOKEN_COOKIE, "", getExpiredAuthCookieOptions());
  cookieStore.set(SUPABASE_REFRESH_TOKEN_COOKIE, "", getExpiredAuthCookieOptions());
  cookieStore.set(APP_AUTH_SESSION_COOKIE, "", getExpiredAuthCookieOptions());

  return NextResponse.json({ ok: true });
}
