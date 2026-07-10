import { createClient } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";

jest.mock("@supabase/supabase-js", () => ({
  createClient: jest.fn()
}));

const createClientMock = createClient as jest.MockedFunction<typeof createClient>;
const config = {
  url: "https://example.supabase.co",
  anonKey: "anon-key"
};

beforeEach(() => {
  const globalForTest = globalThis as typeof globalThis & {
    __diaSupabaseBrowserClient?: unknown;
  };
  delete globalForTest.__diaSupabaseBrowserClient;
  createClientMock.mockReset();
  createClientMock.mockReturnValue({ auth: {} } as ReturnType<typeof createClient>);
});

test("disables browser background auth refresh", () => {
  createSupabaseBrowserClient(config);

  expect(createClientMock).toHaveBeenCalledWith(config.url, config.anonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: true,
      persistSession: true,
      storageKey: "dia-supabase-auth"
    }
  });
});
