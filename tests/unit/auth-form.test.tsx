import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthForm } from "@/app/auth/auth-form";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";

const replaceMock = jest.fn();
const refreshMock = jest.fn();
const signInWithPasswordMock = jest.fn();
const signUpMock = jest.fn();
const fetchMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock
  })
}));

jest.mock("@/lib/auth/supabase-browser", () => ({
  createSupabaseBrowserClient: jest.fn()
}));

const mockCreateSupabaseBrowserClient = createSupabaseBrowserClient as jest.MockedFunction<typeof createSupabaseBrowserClient>;

const config = {
  url: "https://example.supabase.co",
  anonKey: "anon-key"
};
const validPassword = "Password1";

function fillCommonFields(email: string, password: string): void {
  fireEvent.change(screen.getByLabelText(/enter email address/i), {
    target: { value: email }
  });
  fireEvent.change(screen.getByLabelText(/^password$/i), {
    target: { value: password }
  });
}

beforeEach(() => {
  replaceMock.mockReset();
  refreshMock.mockReset();
  signInWithPasswordMock.mockReset();
  signUpMock.mockReset();
  fetchMock.mockReset();

  mockCreateSupabaseBrowserClient.mockReturnValue({
    auth: {
      signInWithPassword: signInWithPasswordMock,
      signUp: signUpMock
    }
  } as unknown as ReturnType<typeof createSupabaseBrowserClient>);

  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true })
  });
});

test("blocks invalid login input before any auth request", async () => {
  render(<AuthForm config={config} mode="login" />);

  fillCommonFields("not-an-email", validPassword);
  fireEvent.click(screen.getByRole("button", { name: "Login" }));

  expect(await screen.findByText("Enter a valid email address.")).toBeVisible();
  expect(signInWithPasswordMock).not.toHaveBeenCalled();
  expect(signUpMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("logs in and redirects to the dashboard when credentials are valid", async () => {
  signInWithPasswordMock.mockResolvedValue({
    data: {
      session: {
        access_token: "access-token",
        refresh_token: "refresh-token",
        expires_in: 3600
      }
    },
    error: null
  });

  render(<AuthForm config={config} mode="login" />);

  fillCommonFields("user@example.com", validPassword);
  fireEvent.click(screen.getByRole("button", { name: "Login" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({
      method: "POST"
    }));
  });
  expect(replaceMock).toHaveBeenCalledWith("/dashboard");
  expect(refreshMock).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Please wait..." })).toBeDisabled();
});

test("shows a generic login error when the provider rejects the credentials", async () => {
  signInWithPasswordMock.mockResolvedValue({
    data: {
      session: null
    },
    error: {
      message: "Invalid login credentials"
    }
  });

  render(<AuthForm config={config} mode="login" />);

  fillCommonFields("user@example.com", validPassword);
  fireEvent.click(screen.getByRole("button", { name: "Login" }));

  expect(await screen.findByText("Invalid email or password.")).toBeVisible();
  expect(replaceMock).not.toHaveBeenCalled();
});

test("signs up and redirects to the dashboard when signup returns a session", async () => {
  signUpMock.mockResolvedValue({
    data: {
      session: {
        access_token: "signup-access-token",
        refresh_token: "signup-refresh-token",
        expires_in: 3600
      }
    },
    error: null
  });

  render(<AuthForm config={config} mode="signup" />);

  fillCommonFields("new-user@example.com", validPassword);
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "New User" }
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

  await waitFor(() => {
    expect(replaceMock).toHaveBeenCalledWith("/dashboard");
  });
  expect(screen.getByRole("button", { name: "Please wait..." })).toBeDisabled();
  expect(signInWithPasswordMock).not.toHaveBeenCalled();
});

test("blocks too-short signup passwords before any auth request", async () => {
  render(<AuthForm config={config} mode="signup" />);

  fillCommonFields("new-user@example.com", "short");
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "New User" }
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

  expect(await screen.findByText("Password must be at least 8 characters.")).toBeVisible();
  expect(signUpMock).not.toHaveBeenCalled();
  expect(signInWithPasswordMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("blocks signup passwords without an uppercase letter before any auth request", async () => {
  render(<AuthForm config={config} mode="signup" />);

  fillCommonFields("new-user@example.com", "password1");
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "New User" }
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

  expect(await screen.findByText("Password must include an uppercase letter.")).toBeVisible();
  expect(signUpMock).not.toHaveBeenCalled();
  expect(signInWithPasswordMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("blocks signup passwords without a number before any auth request", async () => {
  render(<AuthForm config={config} mode="signup" />);

  fillCommonFields("new-user@example.com", "Password");
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "New User" }
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

  expect(await screen.findByText("Password must include a number.")).toBeVisible();
  expect(signUpMock).not.toHaveBeenCalled();
  expect(signInWithPasswordMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("does not retry password login after signup succeeds without a session", async () => {
  signUpMock.mockResolvedValue({
    data: {
      session: null
    },
    error: null
  });

  render(<AuthForm config={config} mode="signup" />);

  fillCommonFields("new-user@example.com", validPassword);
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "New User" }
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

  expect(await screen.findByText("If a new account was created, check your email to confirm it, then log in.")).toBeVisible();
  expect(signInWithPasswordMock).not.toHaveBeenCalled();
  expect(replaceMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("shows confirmation guidance when signup succeeds but cannot establish a session", async () => {
  signUpMock.mockResolvedValue({
    data: {
      session: null
    },
    error: null
  });
  signInWithPasswordMock.mockResolvedValue({
    data: {
      session: null
    },
    error: {
      message: "Email not confirmed"
    }
  });

  render(<AuthForm config={config} mode="signup" />);

  fillCommonFields("confirm-me@example.com", validPassword);
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: "Confirm Me" }
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

  expect(await screen.findByText("If a new account was created, check your email to confirm it, then log in.")).toBeVisible();
  expect(replaceMock).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
