const mockRedirect = jest.fn((url: string): never => {
  throw new Error(`redirect:${url}`);
});

jest.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url)
}));

import LegacyPipelineDetailPage from "@/app/(workspace)/dashboard/pipelines/[pipelineId]/page";
import LegacyPipelinesPage from "@/app/(workspace)/dashboard/pipelines/page";

beforeEach(() => {
  mockRedirect.mockClear();
});

test("redirects the legacy pipelines list route to documents", async () => {
  await expect(LegacyPipelinesPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect:/dashboard/documents");

  expect(mockRedirect).toHaveBeenCalledWith("/dashboard/documents");
});

test("preserves query string values when redirecting the legacy pipelines list route", async () => {
  await expect(
    LegacyPipelinesPage({
      searchParams: Promise.resolve({
        created: "today",
        status: "FAILED",
        tag: ["contract", "invoice"]
      })
    })
  ).rejects.toThrow("redirect:/dashboard/documents?created=today&status=FAILED&tag=contract&tag=invoice");

  expect(mockRedirect).toHaveBeenCalledWith("/dashboard/documents?created=today&status=FAILED&tag=contract&tag=invoice");
});

test("redirects legacy pipeline detail URLs to document detail", async () => {
  await expect(
    LegacyPipelineDetailPage({
      params: Promise.resolve({
        pipelineId: "doc 123"
      })
    })
  ).rejects.toThrow("redirect:/dashboard/documents/doc%20123");

  expect(mockRedirect).toHaveBeenCalledWith("/dashboard/documents/doc%20123");
});
