import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LibraryFilterBar } from "@/components/library-filter-bar";

const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/documents",
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace
  })
}));

beforeEach(() => {
  jest.useRealTimers();
  mockPush.mockReset();
  mockReplace.mockReset();
});

test("clearing an active document search restores the unsearched list while preserving filters", () => {
  render(<LibraryFilterBar query="invoice" created="7d" status="FAILED" />);

  fireEvent.change(screen.getByRole("searchbox", { name: "Search documents by name or exact ID" }), {
    target: {
      value: ""
    }
  });

  expect(mockReplace).toHaveBeenCalledWith("/dashboard/documents?created=7d&status=FAILED");
});

test("searches documents while typing without requiring submit", () => {
  jest.useFakeTimers();
  render(<LibraryFilterBar query="" created="all" status="all" />);

  fireEvent.change(screen.getByRole("searchbox", { name: "Search documents by name or exact ID" }), {
    target: {
      value: "complex"
    }
  });

  act(() => {
    jest.advanceTimersByTime(299);
  });
  expect(mockReplace).not.toHaveBeenCalled();

  act(() => {
    jest.advanceTimersByTime(1);
  });
  expect(mockReplace).toHaveBeenCalledWith("/dashboard/documents?q=complex");
});

test("keeps search input focused when route query props update after live search", () => {
  const { rerender } = render(<LibraryFilterBar query="" created="all" status="all" />);
  const searchbox = screen.getByRole("searchbox", { name: "Search documents by name or exact ID" });

  searchbox.focus();
  fireEvent.change(searchbox, {
    target: {
      value: "complex"
    }
  });
  rerender(<LibraryFilterBar query="complex" created="all" status="all" />);

  expect(searchbox).toHaveFocus();
  expect(searchbox).toHaveValue("complex");
});
