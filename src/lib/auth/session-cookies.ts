import { isProductionRuntime } from "@/lib/env";

export const SUPABASE_ACCESS_TOKEN_COOKIE = "dia-sb-access-token";
export const SUPABASE_REFRESH_TOKEN_COOKIE = "dia-sb-refresh-token";
export const APP_AUTH_SESSION_COOKIE = "dia-auth-user";
export const MAX_ACCESS_TOKEN_COOKIE_AGE_SECONDS = 60 * 60;
export const MAX_REFRESH_TOKEN_COOKIE_AGE_SECONDS = 60 * 60 * 24 * 30;
export const MAX_APP_AUTH_SESSION_COOKIE_AGE_SECONDS = MAX_ACCESS_TOKEN_COOKIE_AGE_SECONDS;

const SUPABASE_AUTH_COOKIE_BASE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  secure: isProductionRuntime(),
  path: "/"
} as const;

export function getAccessTokenCookieOptions(expiresIn: number): typeof SUPABASE_AUTH_COOKIE_BASE_OPTIONS & { maxAge: number } {
  return {
    ...SUPABASE_AUTH_COOKIE_BASE_OPTIONS,
    maxAge: Math.min(expiresIn, MAX_ACCESS_TOKEN_COOKIE_AGE_SECONDS)
  };
}

export function getRefreshTokenCookieOptions(): typeof SUPABASE_AUTH_COOKIE_BASE_OPTIONS & { maxAge: number } {
  return {
    ...SUPABASE_AUTH_COOKIE_BASE_OPTIONS,
    maxAge: MAX_REFRESH_TOKEN_COOKIE_AGE_SECONDS
  };
}

export function getAppAuthSessionCookieOptions(expiresIn: number): typeof SUPABASE_AUTH_COOKIE_BASE_OPTIONS & { maxAge: number } {
  return {
    ...SUPABASE_AUTH_COOKIE_BASE_OPTIONS,
    maxAge: Math.min(expiresIn, MAX_APP_AUTH_SESSION_COOKIE_AGE_SECONDS)
  };
}

export function getExpiredAuthCookieOptions(): typeof SUPABASE_AUTH_COOKIE_BASE_OPTIONS & { maxAge: number } {
  return {
    ...SUPABASE_AUTH_COOKIE_BASE_OPTIONS,
    maxAge: 0
  };
}
