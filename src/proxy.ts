import { NextResponse, type NextRequest } from "next/server";
import {
  getAccessTokenCookieOptions,
  getExpiredAuthCookieOptions,
  getRefreshTokenCookieOptions,
  SUPABASE_ACCESS_TOKEN_COOKIE,
  SUPABASE_REFRESH_TOKEN_COOKIE
} from "@/lib/auth/session-cookies";
import { getOptionalSupabasePublicConfig, type SupabasePublicConfig } from "@/lib/env";

const protectedPagePrefixes = ["/dashboard", "/upload", "/library", "/documents"] as const;
const protectedApiPrefixes = ["/api/documents", "/api/extract"] as const;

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

function redirectToSignIn(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = "/auth";
  url.search = "?mode=login";

  return NextResponse.redirect(url);
}

async function hasValidSupabaseSession(config: SupabasePublicConfig, accessToken: string): Promise<boolean> {
  try {
    const response = await fetch(`${config.url}/auth/v1/user`, {
      headers: {
        apikey: config.anonKey,
        authorization: `Bearer ${accessToken}`
      },
      cache: "no-store"
    });

    return response.ok;
  } catch {
    return false;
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
  try {
    const response = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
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

    const payload: unknown = await response.json();
    if (!isRefreshSessionPayload(payload)) {
      return null;
    }

    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresIn: payload.expires_in
    };
  } catch {
    return null;
  }
}

function clearAuthCookies(response: NextResponse): NextResponse {
  response.cookies.set(SUPABASE_ACCESS_TOKEN_COOKIE, "", getExpiredAuthCookieOptions());
  response.cookies.set(SUPABASE_REFRESH_TOKEN_COOKIE, "", getExpiredAuthCookieOptions());
  return response;
}

function attachAuthCookies(response: NextResponse, session: RefreshSession): NextResponse {
  response.cookies.set(SUPABASE_ACCESS_TOKEN_COOKIE, session.accessToken, getAccessTokenCookieOptions(session.expiresIn));
  response.cookies.set(SUPABASE_REFRESH_TOKEN_COOKIE, session.refreshToken, getRefreshTokenCookieOptions());
  return response;
}

export default async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (!isProtectedPath(pathname)) {
    return NextResponse.next();
  }

  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return NextResponse.next();
  }

  const accessToken = request.cookies.get(SUPABASE_ACCESS_TOKEN_COOKIE)?.value;
  if (!accessToken) {
    return isApiPath(pathname) ? unauthorizedApiResponse() : redirectToSignIn(request);
  }

  const isValidSession = await hasValidSupabaseSession(config, accessToken);
  if (isValidSession) {
    return NextResponse.next();
  }

  const refreshToken = request.cookies.get(SUPABASE_REFRESH_TOKEN_COOKIE)?.value;
  if (refreshToken) {
    const refreshedSession = await refreshSupabaseSession(config, refreshToken);
    if (refreshedSession) {
      return attachAuthCookies(NextResponse.next(), refreshedSession);
    }
  }

  const response = isApiPath(pathname) ? unauthorizedApiResponse() : redirectToSignIn(request);
  return clearAuthCookies(response);
}

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)"]
};
