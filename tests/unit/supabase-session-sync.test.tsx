import "@testing-library/jest-dom";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import { SupabaseSessionSync } from "@/components/auth/supabase-session-sync";
import { HomeAuthActions } from "@/components/home-auth-actions";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";

jest.mock("next/link", () => ({
  __esModule: true,
  default: function MockLink(
    props: import("react").AnchorHTMLAttributes<HTMLAnchorElement> & {
      href: string;
      prefetch?: boolean;
    }
  ): JSX.Element {
    const { children, href, prefetch, ...anchorProps } = props;

    return (
      <a href={href} data-prefetch={String(prefetch)} {...anchorProps}>
        {children}
      </a>
    );
  }
}));

jest.mock("@/lib/auth/supabase-browser", () => ({
  createSupabaseBrowserClient: jest.fn()
}));

const createSupabaseBrowserClientMock = createSupabaseBrowserClient as jest.MockedFunction<typeof createSupabaseBrowserClient>;
const getSessionMock = jest.fn();
const onAuthStateChangeMock = jest.fn();
const unsubscribeMock = jest.fn();
const fetchMock = jest.fn();
const config = {
  url: "https://example.supabase.co",
  anonKey: "anon-key"
};
let authStateCallback: ((event: string, session: Session | null) => void) | null = null;

function createSession(overrides?: Partial<Session>): Session {
  return {
    access_token: "access-token",
    refresh_token: "refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: "user_123",
      app_metadata: {},
      aud: "authenticated",
      created_at: "2026-07-07T00:00:00.000Z",
      user_metadata: {}
    },
    ...overrides
  } as Session;
}

beforeEach(() => {
  authStateCallback = null;
  getSessionMock.mockReset();
  onAuthStateChangeMock.mockReset();
  unsubscribeMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true })
  });

  onAuthStateChangeMock.mockImplementation((callback: typeof authStateCallback) => {
    authStateCallback = callback;
    return {
      data: {
        subscription: {
          unsubscribe: unsubscribeMock
        }
      }
    };
  });
  createSupabaseBrowserClientMock.mockReturnValue({
    auth: {
      getSession: getSessionMock,
      onAuthStateChange: onAuthStateChangeMock
    }
  } as unknown as ReturnType<typeof createSupabaseBrowserClient>);
  global.fetch = fetchMock as unknown as typeof fetch;
});

test("does not clear server auth cookies when the browser Supabase session is missing", async () => {
  getSessionMock.mockResolvedValue({
    data: {
      session: null
    }
  });

  render(<SupabaseSessionSync config={config} />);

  await waitFor(() => {
    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("ignores browser Supabase session lookup failures", async () => {
  getSessionMock.mockRejectedValue(new TypeError("Failed to fetch"));

  render(<SupabaseSessionSync config={config} />);

  await waitFor(() => {
    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("does not clear server auth cookies from a passive signed-out auth event", async () => {
  getSessionMock.mockResolvedValue({
    data: {
      session: null
    }
  });

  render(<SupabaseSessionSync config={config} />);

  await waitFor(() => {
    expect(authStateCallback).not.toBeNull();
  });
  act(() => {
    authStateCallback?.("SIGNED_OUT", null);
  });

  expect(fetchMock).not.toHaveBeenCalled();
});

test("syncs a verified browser session without issuing a session clear on sync failure", async () => {
  getSessionMock.mockResolvedValue({
    data: {
      session: createSession()
    }
  });
  fetchMock.mockResolvedValue({
    ok: false,
    json: async () => ({ code: "UNAUTHORIZED" })
  });

  render(<SupabaseSessionSync config={config} />);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({
      method: "POST"
    }));
  });
  expect(fetchMock).not.toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({
    method: "DELETE"
  }));
});

test("keeps the server-authenticated home action when browser local storage is empty", async () => {
  getSessionMock.mockResolvedValue({
    data: {
      session: null
    }
  });

  render(<HomeAuthActions config={config} initialAuthenticated={true} variant="nav" />);

  await waitFor(() => {
    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });
  expect(screen.getByRole("link", { name: /dashboard/i })).toHaveAttribute("href", "/dashboard");
  expect(fetchMock).not.toHaveBeenCalled();
});
