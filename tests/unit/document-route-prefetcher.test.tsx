import "@testing-library/jest-dom";
import { act, render } from "@testing-library/react";
import { clearDocumentIntentPrefetchCache } from "@/components/document-intent-link";
import { DocumentRoutePrefetcher } from "@/components/document-route-prefetcher";

const mockPrefetch = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    prefetch: mockPrefetch
  })
}));

beforeEach(() => {
  jest.useFakeTimers();
  mockPrefetch.mockReset();
  clearDocumentIntentPrefetchCache();
});

afterEach(() => {
  jest.useRealTimers();
});

test("warms visible document detail routes after the list settles", () => {
  render(
    <DocumentRoutePrefetcher
      delayMs={10}
      hrefs={["/dashboard/documents/doc_1", "/dashboard/documents/doc_2"]}
      intervalMs={5}
    />
  );

  expect(mockPrefetch).not.toHaveBeenCalled();

  act(() => {
    jest.advanceTimersByTime(20);
  });

  expect(mockPrefetch).toHaveBeenCalledTimes(2);
  expect(mockPrefetch).toHaveBeenNthCalledWith(1, "/dashboard/documents/doc_1");
  expect(mockPrefetch).toHaveBeenNthCalledWith(2, "/dashboard/documents/doc_2");
});

test("dedupes and bounds proactive document route prefetches", () => {
  render(
    <DocumentRoutePrefetcher
      delayMs={1}
      hrefs={[
        "/dashboard/documents/doc_1",
        "/dashboard/documents/doc_1",
        "/dashboard/documents/doc_2",
        "/dashboard/documents/doc_3"
      ]}
      intervalMs={1}
      limit={2}
    />
  );

  act(() => {
    jest.advanceTimersByTime(10);
  });

  expect(mockPrefetch).toHaveBeenCalledTimes(2);
  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/documents/doc_1");
  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/documents/doc_2");
  expect(mockPrefetch).not.toHaveBeenCalledWith("/dashboard/documents/doc_3");
});
