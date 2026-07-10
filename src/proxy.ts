import { NextResponse, type NextRequest } from "next/server";
import {
  APP_AUTH_SESSION_COOKIE,
  getAccessTokenCookieOptions,
  getAppAuthSessionCookieOptions,
  getExpiredAuthCookieOptions,
  getRefreshTokenCookieOptions,
  SUPABASE_ACCESS_TOKEN_COOKIE,
  SUPABASE_REFRESH_TOKEN_COOKIE
} from "@/lib/auth/session-cookies";
import { signAppAuthSession, verifyAppAuthSession } from "@/lib/auth/app-session";
import { isSupabaseAuthUnavailableError } from "@/lib/auth/supabase-errors";
import {
  TRUSTED_AUTH_USER_EMAIL_HEADER,
  TRUSTED_AUTH_USER_APP_METADATA_HEADER,
  TRUSTED_AUTH_USER_ID_HEADER,
  TRUSTED_AUTH_USER_NAME_HEADER,
  TRUSTED_AUTH_USER_SIGNED_AT_HEADER,
  TRUSTED_AUTH_USER_SIGNATURE_HEADER,
  signTrustedAuthUser
} from "@/lib/auth/trusted-auth-headers";
import { getOptionalSupabasePublicConfig, getOptionalTrustedAuthHeaderSecret, type SupabasePublicConfig } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";

const protectedPagePrefixes = ["/dashboard", "/upload", "/library", "/documents", "/matrix", "/settings"] as const;
const protectedApiPrefixes = ["/api/documents", "/api/extract", "/api/projects", "/api/queue"] as const;

function isProtectedPath(pathname: string): boolean {
  return (
    protectedPagePrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ||
    protectedApiPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  );
}

function isApiPath(pathname: string): boolean {
  return pathname.startsWith("/api/");
}

function unauthorizedApiResponse(): NextResponse {
  return NextResponse.json(
    {
      error: "You must be signed in to continue.",
      code: "UNAUTHORIZED"
    },
    { status: 401 }
  );
}

function authProviderUnavailableResponse(): NextResponse {
  return NextResponse.json(
    {
      error: "Authentication provider is temporarily unavailable. Please try again.",
      code: "INTERNAL_ERROR"
    },
    { status: 503 }
  );
}

function redirectToSignIn(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = "/auth";
  url.search = "?mode=login";

  return NextResponse.redirect(url);
}

type ValidatedSupabaseUser = {
  id: string;
  email?: string;
  name?: string;
  app_metadata?: Record<string, unknown>;
};

class SupabaseAuthProviderUnavailableError extends Error {
  constructor() {
    super("Supabase Auth provider is unavailable.");
    this.name = "SupabaseAuthProviderUnavailableError";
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

function parseSupabaseUser(payload: unknown): ValidatedSupabaseUser | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const id = record.id;
  if (typeof id !== "string" || id.trim().length === 0) {
    return null;
  }

  const email = record.email;

  return {
    id,
    email: typeof email === "string" && email.trim().length > 0 ? email.trim() : undefined,
    name: readMetadataString(record.user_metadata, ["name", "full_name", "display_name"]),
    app_metadata: readMetadataRecord(record.app_metadata)
  };
}

function isProviderUnavailableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function throwAuthProviderUnavailable(error: unknown): never {
  logServerError("Supabase auth provider unavailable during proxy auth refresh.", error);
  throw new SupabaseAuthProviderUnavailableError();
}

async function fetchSupabaseAuth(input: RequestInfo | URL, init: RequestInit): Promise<Response> {
  try {
    const response = await fetch(input, init);
    if (isProviderUnavailableStatus(response.status)) {
      throwAuthProviderUnavailable(new Error(`Supabase Auth responded with status ${response.status}.`));
    }

    return response;
  } catch (error) {
    if (error instanceof SupabaseAuthProviderUnavailableError) {
      throw error;
    }

    throwAuthProviderUnavailable(error);
  }
}

async function getValidSupabaseUser(config: SupabasePublicConfig, accessToken: string): Promise<ValidatedSupabaseUser | null> {
  const response = await fetchSupabaseAuth(`${config.url}/auth/v1/user`, {
    headers: {
      apikey: config.anonKey,
      authorization: `Bearer ${accessToken}`
    },
    cache: "no-store"
  });

  if (!response.ok) {
    return null;
  }

  try {
    return parseSupabaseUser(await response.json());
  } catch (error) {
    if (isSupabaseAuthUnavailableError(error)) {
      throwAuthProviderUnavailable(error);
    }
    return null;
  }
}

type RefreshSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

function isRefreshSessionPayload(payload: unknown): payload is {
  access_token: string;
  refresh_token: string;
  expires_in: number;
} {
  return (
    Boolean(payload) &&
    typeof payload === "object" &&
    typeof (payload as { access_token?: unknown }).access_token === "string" &&
    typeof (payload as { refresh_token?: unknown }).refresh_token === "string" &&
    typeof (payload as { expires_in?: unknown }).expires_in === "number"
  );
}

async function refreshSupabaseSession(config: SupabasePublicConfig, refreshToken: string): Promise<RefreshSession | null> {
  const response = await fetchSupabaseAuth(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: {
      apikey: config.anonKey,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      refresh_token: refreshToken
    }),
    cache: "no-store"
  });

  if (!response.ok) {
    return null;
  }

  try {
    const payload: unknown = await response.json();
    if (!isRefreshSessionPayload(payload)) {
      return null;
    }

    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresIn: payload.expires_in
    };
  } catch (error) {
    if (isSupabaseAuthUnavailableError(error)) {
      throwAuthProviderUnavailable(error);
    }
    return null;
  }
}

function clearAuthCookies(response: NextResponse): NextResponse {
  response.cookies.set(SUPABASE_ACCESS_TOKEN_COOKIE, "", getExpiredAuthCookieOptions());
  response.cookies.set(SUPABASE_REFRESH_TOKEN_COOKIE, "", getExpiredAuthCookieOptions());
  response.cookies.set(APP_AUTH_SESSION_COOKIE, "", getExpiredAuthCookieOptions());
  return response;
}

async function attachAuthCookies(
  response: NextResponse,
  session: RefreshSession,
  user: ValidatedSupabaseUser,
  signingSecret: string | undefined
): Promise<NextResponse> {
  response.cookies.set(SUPABASE_ACCESS_TOKEN_COOKIE, session.accessToken, getAccessTokenCookieOptions(session.expiresIn));
  response.cookies.set(SUPABASE_REFRESH_TOKEN_COOKIE, session.refreshToken, getRefreshTokenCookieOptions());
  if (signingSecret) {
    response.cookies.set(
      APP_AUTH_SESSION_COOKIE,
      await signAppAuthSession(user, signingSecret, session.expiresIn),
      getAppAuthSessionCookieOptions(session.expiresIn)
    );
  }
  return response;
}

async function forwardAuthenticatedUser(request: NextRequest, user: ValidatedSupabaseUser): Promise<NextResponse> {
  const signingSecret = getOptionalTrustedAuthHeaderSecret();
  if (!signingSecret) {
    return stripTrustedAuthHeaders(request);
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(TRUSTED_AUTH_USER_ID_HEADER, user.id);

  if (user.email) {
    requestHeaders.set(TRUSTED_AUTH_USER_EMAIL_HEADER, user.email);
  } else {
    requestHeaders.delete(TRUSTED_AUTH_USER_EMAIL_HEADER);
  }

  if (user.name) {
    requestHeaders.set(TRUSTED_AUTH_USER_NAME_HEADER, user.name);
  } else {
    requestHeaders.delete(TRUSTED_AUTH_USER_NAME_HEADER);
  }

  if (user.app_metadata) {
    requestHeaders.set(TRUSTED_AUTH_USER_APP_METADATA_HEADER, JSON.stringify(user.app_metadata));
  } else {
    requestHeaders.delete(TRUSTED_AUTH_USER_APP_METADATA_HEADER);
  }

  const signedAt = Date.now();
  requestHeaders.set(TRUSTED_AUTH_USER_SIGNED_AT_HEADER, signedAt.toString());
  requestHeaders.set(TRUSTED_AUTH_USER_SIGNATURE_HEADER, await signTrustedAuthUser(user, signingSecret, signedAt));

  return NextResponse.next({
    request: {
      headers: requestHeaders
    }
  });
}

function stripTrustedAuthHeaders(request: NextRequest): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(TRUSTED_AUTH_USER_ID_HEADER);
  requestHeaders.delete(TRUSTED_AUTH_USER_EMAIL_HEADER);
  requestHeaders.delete(TRUSTED_AUTH_USER_NAME_HEADER);
  requestHeaders.delete(TRUSTED_AUTH_USER_APP_METADATA_HEADER);
  requestHeaders.delete(TRUSTED_AUTH_USER_SIGNED_AT_HEADER);
  requestHeaders.delete(TRUSTED_AUTH_USER_SIGNATURE_HEADER);

  return NextResponse.next({
    request: {
      headers: requestHeaders
    }
  });
}

async function refreshAndForwardAuthenticatedUser(
  request: NextRequest,
  config: SupabasePublicConfig,
  signingSecret: string | undefined
): Promise<NextResponse | null> {
  const refreshToken = request.cookies.get(SUPABASE_REFRESH_TOKEN_COOKIE)?.value;
  if (!refreshToken) {
    return null;
  }

  const refreshedSession = await refreshSupabaseSession(config, refreshToken);
  if (!refreshedSession) {
    return null;
  }

  const refreshedUser = await getValidSupabaseUser(config, refreshedSession.accessToken);
  if (!refreshedUser) {
    return null;
  }

  return attachAuthCookies(await forwardAuthenticatedUser(request, refreshedUser), refreshedSession, refreshedUser, signingSecret);
}

export default async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (!isProtectedPath(pathname)) {
    return stripTrustedAuthHeaders(request);
  }

  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return stripTrustedAuthHeaders(request);
  }

  const signingSecret = getOptionalTrustedAuthHeaderSecret();
  const appAuthSession = signingSecret ? request.cookies.get(APP_AUTH_SESSION_COOKIE)?.value : undefined;
  if (signingSecret && appAuthSession) {
    const user = await verifyAppAuthSession(appAuthSession, signingSecret);
    if (user) {
      return forwardAuthenticatedUser(request, user);
    }
  }

  let refreshedResponse: NextResponse | null;
  try {
    refreshedResponse = await refreshAndForwardAuthenticatedUser(request, config, signingSecret);
  } catch (error) {
    if (error instanceof SupabaseAuthProviderUnavailableError) {
      return authProviderUnavailableResponse();
    }

    throw error;
  }
  if (refreshedResponse) {
    return refreshedResponse;
  }

  const response = isApiPath(pathname) ? unauthorizedApiResponse() : redirectToSignIn(request);
  return clearAuthCookies(response);
}

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)"]
};
