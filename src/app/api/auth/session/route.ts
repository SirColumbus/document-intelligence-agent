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
import { AppError, authNotConfigured, authProviderUnavailable, badRequest, toApiError, unauthorized } from "@/lib/api-error";
import { getOptionalSupabasePublicConfig, getOptionalTrustedAuthHeaderSecret } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";

export const dynamic = "force-dynamic";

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

function toAppAuthSessionUser(user: { id: string; email?: string; user_metadata?: unknown }): AppAuthSessionUser {
  return {
    id: user.id,
    email: user.email,
    name: readMetadataString(user.user_metadata, ["name", "full_name", "display_name"])
  };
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

    const { data, error } = await client.auth.getUser(parsed.data.accessToken).catch((error: unknown) => {
      logServerError("Supabase auth provider unavailable during session sync.", error);
      throw authProviderUnavailable();
    });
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
