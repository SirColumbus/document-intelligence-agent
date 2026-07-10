/**
 * @jest-environment node
 */
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { DELETE, POST } from "@/app/api/auth/session/route";
import { getOptionalSupabasePublicConfig, getOptionalTrustedAuthHeaderSecret } from "@/lib/env";
import { APP_AUTH_SESSION_COOKIE } from "@/lib/auth/session-cookies";
import { logServerError } from "@/lib/server/logger";

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body
    })
  }
}));

jest.mock("next/headers", () => ({
  cookies: jest.fn()
}));

jest.mock("@supabase/supabase-js", () => ({
  createClient: jest.fn()
}));

jest.mock("@/lib/env", () => ({
  getOptionalSupabasePublicConfig: jest.fn(),
  getOptionalTrustedAuthHeaderSecret: jest.fn(),
  isProductionRuntime: jest.fn(() => false)
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

type MockGetUserResult =
  | {
      data: {
        user: {
          id: string;
          email?: string;
          user_metadata?: Record<string, unknown>;
        };
      };
      error: null;
    }
  | {
      data: {
        user: null;
      };
      error: unknown;
    };

const createClientMock = createClient as jest.MockedFunction<typeof createClient>;
const cookiesMock = cookies as jest.MockedFunction<typeof cookies>;
const getOptionalSupabasePublicConfigMock = getOptionalSupabasePublicConfig as jest.MockedFunction<typeof getOptionalSupabasePublicConfig>;
const getOptionalTrustedAuthHeaderSecretMock = getOptionalTrustedAuthHeaderSecret as jest.MockedFunction<typeof getOptionalTrustedAuthHeaderSecret>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const getUserMock = jest.fn<Promise<MockGetUserResult>, [string]>();
const setCookieMock = jest.fn();

function createJsonRequest(payload: unknown): Request {
  return {
    json: async () => payload
  } as Request;
}

beforeEach(() => {
  jest.resetAllMocks();
  getOptionalSupabasePublicConfigMock.mockReturnValue({
    url: "https://example.supabase.co",
    anonKey: "anon-key"
  });
  getOptionalTrustedAuthHeaderSecretMock.mockReturnValue("service-role-key");
  createClientMock.mockReturnValue({
    auth: {
      getUser: getUserMock
    }
  } as unknown as ReturnType<typeof createClient>);
  cookiesMock.mockResolvedValue({
    set: setCookieMock
  } as unknown as Awaited<ReturnType<typeof cookies>>);
});

describe("auth session route", () => {
  it("sets auth cookies after Supabase validates the access token", async () => {
    getUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user_123",
          email: "user@example.com",
          user_metadata: {
            name: "Test User"
          }
        }
      },
      error: null
    });

    const response = await POST(createJsonRequest({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(response.status).toBe(200);
    expect(getUserMock).toHaveBeenCalledWith("access-token");
    expect(setCookieMock).toHaveBeenCalledTimes(3);
    expect(setCookieMock).toHaveBeenCalledWith(APP_AUTH_SESSION_COOKIE, expect.stringMatching(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/), expect.objectContaining({
      maxAge: 3600
    }));
  });

  it("rejects invalid auth session payloads without calling Supabase", async () => {
    const response = await POST(createJsonRequest({
      accessToken: "",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toMatchObject({
      code: "BAD_REQUEST",
      error: "Invalid auth session payload."
    });
    expect(response.status).toBe(400);
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("rejects tokens Supabase does not validate", async () => {
    getUserMock.mockResolvedValue({
      data: {
        user: null
      },
      error: new Error("invalid token")
    });

    const response = await POST(createJsonRequest({
      accessToken: "bad-access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toMatchObject({
      code: "UNAUTHORIZED",
      error: "You must be signed in to continue."
    });
    expect(response.status).toBe(401);
    expect(getUserMock).toHaveBeenCalledTimes(1);
    expect(setCookieMock).not.toHaveBeenCalled();
  });

  it("returns a controlled unavailable response when Supabase Auth cannot be reached", async () => {
    const providerError = new TypeError("fetch failed");
    getUserMock.mockRejectedValue(providerError);

    const response = await POST(createJsonRequest({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toMatchObject({
      code: "INTERNAL_ERROR",
      error: "Authentication provider is temporarily unavailable. Please try again."
    });
    expect(response.status).toBe(503);
    expect(logServerErrorMock).toHaveBeenCalledWith("Supabase auth provider unavailable during session sync.", providerError);
    expect(getUserMock).toHaveBeenCalledTimes(3);
    expect(setCookieMock).not.toHaveBeenCalled();
  });

  it("retries transient Supabase Auth socket failures before setting session cookies", async () => {
    getUserMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce({
        data: {
          user: {
            id: "user_123",
            email: "user@example.com",
            user_metadata: {
              name: "Test User"
            }
          }
        },
        error: null
      });

    const response = await POST(createJsonRequest({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(response.status).toBe(200);
    expect(getUserMock).toHaveBeenCalledTimes(2);
    expect(logServerErrorMock).not.toHaveBeenCalled();
    expect(setCookieMock).toHaveBeenCalledWith(APP_AUTH_SESSION_COOKIE, expect.stringMatching(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/), expect.objectContaining({
      maxAge: 3600
    }));
  });

  it("does not retry non-retryable Supabase Auth DNS failures", async () => {
    const dnsError = Object.assign(new Error("getaddrinfo ENOTFOUND lhenymeqikwwkfztqran.supabase.co"), {
      code: "ENOTFOUND"
    });
    const providerError = Object.assign(new TypeError("fetch failed"), {
      cause: dnsError
    });
    getUserMock.mockRejectedValue(providerError);

    const response = await POST(createJsonRequest({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toMatchObject({
      code: "INTERNAL_ERROR",
      error: "Authentication provider is temporarily unavailable. Please try again."
    });
    expect(response.status).toBe(503);
    expect(getUserMock).toHaveBeenCalledTimes(1);
    expect(logServerErrorMock).toHaveBeenCalledWith("Supabase auth provider unavailable during session sync.", providerError);
    expect(setCookieMock).not.toHaveBeenCalled();
  });

  it("returns a controlled unavailable response when Supabase Auth reports a retryable fetch failure", async () => {
    const providerError = {
      name: "AuthRetryableFetchError",
      message: "fetch failed",
      status: 0
    };
    getUserMock.mockResolvedValue({
      data: {
        user: null
      },
      error: providerError
    });

    const response = await POST(createJsonRequest({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      expiresIn: 3600
    }));

    await expect(response.json()).resolves.toMatchObject({
      code: "INTERNAL_ERROR",
      error: "Authentication provider is temporarily unavailable. Please try again."
    });
    expect(response.status).toBe(503);
    expect(logServerErrorMock).toHaveBeenCalledWith("Supabase auth provider unavailable during session sync.", providerError);
    expect(getUserMock).toHaveBeenCalledTimes(3);
    expect(setCookieMock).not.toHaveBeenCalled();
  });

  it("clears the local app session when clearing auth cookies", async () => {
    const response = await DELETE();

    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(setCookieMock).toHaveBeenCalledWith(APP_AUTH_SESSION_COOKIE, "", expect.objectContaining({
      maxAge: 0
    }));
  });
});
