/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";
import proxy from "@/proxy";
import {
  APP_AUTH_SESSION_COOKIE,
  SUPABASE_ACCESS_TOKEN_COOKIE,
  SUPABASE_REFRESH_TOKEN_COOKIE
} from "@/lib/auth/session-cookies";
import { signAppAuthSession } from "@/lib/auth/app-session";
import {
  TRUSTED_AUTH_USER_APP_METADATA_HEADER,
  TRUSTED_AUTH_USER_EMAIL_HEADER,
  TRUSTED_AUTH_USER_ID_HEADER,
  TRUSTED_AUTH_USER_NAME_HEADER,
  TRUSTED_AUTH_USER_SIGNED_AT_HEADER,
  TRUSTED_AUTH_USER_SIGNATURE_HEADER
} from "@/lib/auth/trusted-auth-headers";
import { logServerError } from "@/lib/server/logger";

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>();
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json"
    }
  });
}

describe("proxy auth refresh", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key"
    };
    global.fetch = fetchMock;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("forwards a valid local app session without validating the access token through Supabase", async () => {
    const appSession = await signAppAuthSession({
      id: "user_123",
      email: "user@example.com",
      name: "Test User"
    }, "service-role-key", 3600);

    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${SUPABASE_ACCESS_TOKEN_COOKIE}=access-token; ${APP_AUTH_SESSION_COOKIE}=${appSession}`,
        [TRUSTED_AUTH_USER_ID_HEADER]: "spoofed-user"
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).toBe("user_123");
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_EMAIL_HEADER}`)).toBe("user@example.com");
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_NAME_HEADER}`)).toBe("Test User");
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNED_AT_HEADER}`)).toMatch(/^\d+$/);
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNATURE_HEADER}`)).toMatch(/^[a-f0-9]{64}$/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards signed app metadata from a valid local app session", async () => {
    const appSession = await signAppAuthSession({
      id: "admin_123",
      email: "admin@example.com",
      name: "Admin User",
      app_metadata: {
        role: "admin"
      }
    }, "service-role-key", 3600);

    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${SUPABASE_ACCESS_TOKEN_COOKIE}=access-token; ${APP_AUTH_SESSION_COOKIE}=${appSession}`
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).toBe("admin_123");
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_APP_METADATA_HEADER}`)).toBe(JSON.stringify({ role: "admin" }));
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNATURE_HEADER}`)).toMatch(/^[a-f0-9]{64}$/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes a protected request when the access cookie is missing but the refresh cookie is valid", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        access_token: "new-access-token",
        refresh_token: "new-refresh-token",
        expires_in: 3600
      }))
      .mockResolvedValueOnce(jsonResponse({
        id: "user_123",
        email: "user@example.com",
        user_metadata: {
          name: "Test User"
        }
      }));

    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${SUPABASE_REFRESH_TOKEN_COOKIE}=old-refresh-token`
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).toBe("user_123");
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNED_AT_HEADER}`)).toMatch(/^\d+$/);
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNATURE_HEADER}`)).toMatch(/^[a-f0-9]{64}$/);
    expect(response.headers.get("set-cookie")).toContain(`${SUPABASE_ACCESS_TOKEN_COOKIE}=new-access-token`);
    expect(response.headers.get("set-cookie")).toContain(`${SUPABASE_REFRESH_TOKEN_COOKIE}=new-refresh-token`);
    expect(response.headers.get("set-cookie")).toContain(`${APP_AUTH_SESSION_COOKIE}=`);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://example.supabase.co/auth/v1/token?grant_type=refresh_token",
      expect.objectContaining({
        method: "POST"
      })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://example.supabase.co/auth/v1/user",
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: "Bearer new-access-token"
        })
      })
    );
  });

  it("falls back to refresh when the local app session is invalid", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        access_token: "new-access-token",
        refresh_token: "new-refresh-token",
        expires_in: 3600
      }))
      .mockResolvedValueOnce(jsonResponse({
        id: "user_123",
        email: "user@example.com"
      }));

    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${APP_AUTH_SESSION_COOKIE}=invalid-session; ${SUPABASE_REFRESH_TOKEN_COOKIE}=old-refresh-token`
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).toBe("user_123");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to refresh when the local app session is expired", async () => {
    const expiredAppSession = await signAppAuthSession({
      id: "stale-user"
    }, "service-role-key", -1);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        access_token: "new-access-token",
        refresh_token: "new-refresh-token",
        expires_in: 3600
      }))
      .mockResolvedValueOnce(jsonResponse({
        id: "user_123",
        email: "user@example.com"
      }));

    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${APP_AUTH_SESSION_COOKIE}=${expiredAppSession}; ${SUPABASE_REFRESH_TOKEN_COOKIE}=old-refresh-token`
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).toBe("user_123");
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).not.toBe("stale-user");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns 503 without clearing cookies when Supabase Auth refresh cannot be reached", async () => {
    const providerError = new TypeError("fetch failed");
    fetchMock.mockRejectedValue(providerError);

    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${SUPABASE_REFRESH_TOKEN_COOKIE}=old-refresh-token`
      }
    });

    const response = await proxy(request);
    const payload = await response.json() as { code?: string; error?: string };

    expect(response.status).toBe(503);
    expect(payload).toEqual({
      error: "Authentication provider is temporarily unavailable. Please try again.",
      code: "INTERNAL_ERROR"
    });
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logServerErrorMock).toHaveBeenCalledWith("Supabase auth provider unavailable during proxy auth refresh.", providerError);
  });

  it("redirects and clears auth cookies when no valid local app session or refresh token exists", async () => {
    const request = new NextRequest("http://localhost/library", {
      headers: {
        cookie: `${APP_AUTH_SESSION_COOKIE}=invalid-session`
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/auth?mode=login");
    expect(response.headers.get("set-cookie")).toContain(`${SUPABASE_ACCESS_TOKEN_COOKIE}=`);
    expect(response.headers.get("set-cookie")).toContain(`${SUPABASE_REFRESH_TOKEN_COOKIE}=`);
    expect(response.headers.get("set-cookie")).toContain(`${APP_AUTH_SESSION_COOKIE}=`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["/matrix", "/settings"])("protects the workspace page route %s at the proxy boundary", async (pathname) => {
    const request = new NextRequest(`http://localhost${pathname}`);

    const response = await proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/auth?mode=login");
    expect(response.headers.get("set-cookie")).toContain(`${SUPABASE_ACCESS_TOKEN_COOKIE}=`);
    expect(response.headers.get("set-cookie")).toContain(`${SUPABASE_REFRESH_TOKEN_COOKIE}=`);
    expect(response.headers.get("set-cookie")).toContain(`${APP_AUTH_SESSION_COOKIE}=`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["/api/projects", "/api/queue/health"])("protects the workspace API route %s at the proxy boundary", async (pathname) => {
    const request = new NextRequest(`http://localhost${pathname}`);

    const response = await proxy(request);
    const payload = await response.json() as { code?: string; error?: string };

    expect(response.status).toBe(401);
    expect(payload).toEqual({
      error: "You must be signed in to continue.",
      code: "UNAUTHORIZED"
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("strips spoofed auth headers on protected requests when Supabase auth is not configured", async () => {
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key"
    };

    const request = new NextRequest("http://localhost/library", {
      headers: {
        [TRUSTED_AUTH_USER_ID_HEADER]: "spoofed-user",
        [TRUSTED_AUTH_USER_SIGNED_AT_HEADER]: "123",
        [TRUSTED_AUTH_USER_SIGNATURE_HEADER]: "spoofed-signature"
      }
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_ID_HEADER}`)).toBeNull();
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNED_AT_HEADER}`)).toBeNull();
    expect(response.headers.get(`x-middleware-request-${TRUSTED_AUTH_USER_SIGNATURE_HEADER}`)).toBeNull();
    expect(response.headers.get("x-middleware-override-headers")).not.toContain(TRUSTED_AUTH_USER_ID_HEADER);
    expect(response.headers.get("x-middleware-override-headers")).not.toContain(TRUSTED_AUTH_USER_SIGNED_AT_HEADER);
    expect(response.headers.get("x-middleware-override-headers")).not.toContain(TRUSTED_AUTH_USER_SIGNATURE_HEADER);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
