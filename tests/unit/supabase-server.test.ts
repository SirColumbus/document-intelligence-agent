/**
 * @jest-environment node
 */
import { createClient } from "@supabase/supabase-js";
import { getCurrentUser, requireCurrentUser } from "@/lib/auth/supabase-server";
import { signAppAuthSession } from "@/lib/auth/app-session";
import { APP_AUTH_SESSION_COOKIE, SUPABASE_ACCESS_TOKEN_COOKIE } from "@/lib/auth/session-cookies";
import { logServerError } from "@/lib/server/logger";
import {
  TRUSTED_AUTH_USER_APP_METADATA_HEADER,
  TRUSTED_AUTH_USER_ID_HEADER,
  TRUSTED_AUTH_USER_SIGNED_AT_HEADER,
  TRUSTED_AUTH_USER_SIGNATURE_HEADER,
  signTrustedAuthUser
} from "@/lib/auth/trusted-auth-headers";

const mockHeaders = jest.fn();
const mockCookies = jest.fn();

jest.mock("next/headers", () => ({
  headers: () => mockHeaders(),
  cookies: () => mockCookies()
}));

jest.mock("@supabase/supabase-js", () => ({
  createClient: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

const createClientMock = createClient as jest.MockedFunction<typeof createClient>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const getUserMock = jest.fn();

function setCookieValues(values: Record<string, string> = {}): void {
  mockCookies.mockResolvedValue({
    get: jest.fn((name: string) => {
      const value = values[name];
      return value ? { value } : undefined;
    })
  });
}

describe("server auth trusted headers", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key"
    };
    mockHeaders.mockResolvedValue(new Headers());
    setCookieValues();
    createClientMock.mockReturnValue({
      auth: {
        getUser: getUserMock
      }
    } as unknown as ReturnType<typeof createClient>);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("rejects a spoofed forwarded user header when the proxy signature is missing", async () => {
    mockHeaders.mockResolvedValue(new Headers({
      [TRUSTED_AUTH_USER_ID_HEADER]: "attacker-user"
    }));

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("rejects a spoofed forwarded user header when the proxy signature is invalid", async () => {
    const signedAt = Date.now().toString();
    mockHeaders.mockResolvedValue(new Headers({
      [TRUSTED_AUTH_USER_ID_HEADER]: "attacker-user",
      [TRUSTED_AUTH_USER_SIGNED_AT_HEADER]: signedAt,
      [TRUSTED_AUTH_USER_SIGNATURE_HEADER]: "bad-signature"
    }));

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("rejects a forwarded user header when the proxy signature is correctly signed but stale", async () => {
    const signedAt = Date.now() - 60_000;
    const signature = await signTrustedAuthUser({ id: "user_123" }, "service-role-key", signedAt);
    mockHeaders.mockResolvedValue(new Headers({
      [TRUSTED_AUTH_USER_ID_HEADER]: "user_123",
      [TRUSTED_AUTH_USER_SIGNED_AT_HEADER]: signedAt.toString(),
      [TRUSTED_AUTH_USER_SIGNATURE_HEADER]: signature
    }));

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("accepts a forwarded user header only when the proxy signature is valid and fresh", async () => {
    const signedAt = Date.now();
    const signature = await signTrustedAuthUser({ id: "user_123" }, "service-role-key", signedAt);
    mockHeaders.mockResolvedValue(new Headers({
      [TRUSTED_AUTH_USER_ID_HEADER]: "user_123",
      [TRUSTED_AUTH_USER_SIGNED_AT_HEADER]: signedAt.toString(),
      [TRUSTED_AUTH_USER_SIGNATURE_HEADER]: signature
    }));

    await expect(getCurrentUser()).resolves.toMatchObject({
      id: "user_123"
    });
  });

  it("rejects forwarded app metadata when it is not covered by the proxy signature", async () => {
    const signedAt = Date.now();
    const signature = await signTrustedAuthUser({ id: "user_123" }, "service-role-key", signedAt);
    mockHeaders.mockResolvedValue(new Headers({
      [TRUSTED_AUTH_USER_ID_HEADER]: "user_123",
      [TRUSTED_AUTH_USER_APP_METADATA_HEADER]: JSON.stringify({ role: "admin" }),
      [TRUSTED_AUTH_USER_SIGNED_AT_HEADER]: signedAt.toString(),
      [TRUSTED_AUTH_USER_SIGNATURE_HEADER]: signature
    }));

    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("accepts a signed local app session without calling Supabase Auth", async () => {
    const appSession = await signAppAuthSession(
      {
        id: "user_123",
        email: "user@example.com",
        name: "Test User"
      },
      "service-role-key",
      3600
    );
    setCookieValues({
      [APP_AUTH_SESSION_COOKIE]: appSession
    });

    await expect(getCurrentUser()).resolves.toEqual({
      id: "user_123",
      email: "user@example.com",
      name: "Test User",
      user_metadata: {
        name: "Test User"
      }
    });
    expect(createClientMock).not.toHaveBeenCalled();
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("does not authenticate an invalid local app session when no Supabase access token exists", async () => {
    setCookieValues({
      [APP_AUTH_SESSION_COOKIE]: "not-a-valid-session"
    });

    await expect(getCurrentUser()).resolves.toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("falls back to Supabase access-token validation when the local app session is invalid", async () => {
    setCookieValues({
      [APP_AUTH_SESSION_COOKIE]: "not-a-valid-session",
      [SUPABASE_ACCESS_TOKEN_COOKIE]: "access-token"
    });
    getUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user_456",
          email: "fallback@example.com",
          user_metadata: {
            name: "Fallback User"
          }
        }
      },
      error: null
    });

    await expect(getCurrentUser()).resolves.toMatchObject({
      id: "user_456",
      email: "fallback@example.com",
      name: "Fallback User"
    });
    expect(getUserMock).toHaveBeenCalledWith("access-token");
  });

  it("returns a controlled unavailable error when Supabase Auth token validation throws", async () => {
    const providerError = new TypeError("fetch failed");
    setCookieValues({
      [SUPABASE_ACCESS_TOKEN_COOKIE]: "access-token"
    });
    getUserMock.mockRejectedValue(providerError);

    await expect(requireCurrentUser()).rejects.toMatchObject({
      message: "Authentication provider is temporarily unavailable. Please try again.",
      status: 503
    });
    expect(logServerErrorMock).toHaveBeenCalledWith("Supabase auth provider unavailable during current user lookup.", providerError);
  });

  it("returns a controlled unavailable error when Supabase Auth reports a retryable fetch failure", async () => {
    const providerError = {
      name: "AuthRetryableFetchError",
      message: "fetch failed",
      status: 0
    };
    setCookieValues({
      [SUPABASE_ACCESS_TOKEN_COOKIE]: "access-token"
    });
    getUserMock.mockResolvedValue({
      data: {
        user: null
      },
      error: providerError
    });

    await expect(requireCurrentUser()).rejects.toMatchObject({
      message: "Authentication provider is temporarily unavailable. Please try again.",
      status: 503
    });
    expect(logServerErrorMock).toHaveBeenCalledWith("Supabase auth provider unavailable during current user lookup.", providerError);
  });

  it("rejects an expired local app session without defaulting to an authenticated user", async () => {
    const expiredAppSession = await signAppAuthSession(
      {
        id: "stale-user",
        email: "stale@example.com"
      },
      "service-role-key",
      -1
    );
    setCookieValues({
      [APP_AUTH_SESSION_COOKIE]: expiredAppSession
    });

    await expect(getCurrentUser()).resolves.toBeNull();
    expect(createClientMock).not.toHaveBeenCalled();
    expect(getUserMock).not.toHaveBeenCalled();
  });
});
