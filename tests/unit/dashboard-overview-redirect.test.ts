const mockRedirect = jest.fn((url: string): never => {
  throw new Error(`redirect:${url}`);
});

jest.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url)
}));

import DashboardOverviewRedirectPage from "@/app/(workspace)/dashboard/overview/page";

beforeEach(() => {
  mockRedirect.mockClear();
});

test("redirects the legacy dashboard overview route to documents", async () => {
  await expect(DashboardOverviewRedirectPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect:/dashboard/documents");

  expect(mockRedirect).toHaveBeenCalledWith("/dashboard/documents");
});

test("preserves query string values when redirecting legacy dashboard overview URLs", async () => {
  await expect(
    DashboardOverviewRedirectPage({
      searchParams: Promise.resolve({
        created: "today",
        status: "FAILED",
        tag: ["contract", "invoice"]
      })
    })
  ).rejects.toThrow("redirect:/dashboard/documents?created=today&status=FAILED&tag=contract&tag=invoice");

  expect(mockRedirect).toHaveBeenCalledWith("/dashboard/documents?created=today&status=FAILED&tag=contract&tag=invoice");
});
