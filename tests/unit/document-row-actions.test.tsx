import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentRowActions } from "@/components/document-row-actions";
import { toast } from "sonner";

const refreshMock = jest.fn();
const fetchMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock
  })
}));

jest.mock("sonner", () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn()
  }
}));

const toastSuccessMock = toast.success as jest.MockedFunction<typeof toast.success>;
const toastErrorMock = toast.error as jest.MockedFunction<typeof toast.error>;

beforeEach(() => {
  refreshMock.mockReset();
  fetchMock.mockReset();
  toastSuccessMock.mockReset();
  toastErrorMock.mockReset();
  global.fetch = fetchMock;
});

test("opens archive confirmation from the delete action and soft archives the document", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        documentId: "doc_123",
        archived: true,
        archivedAt: "2026-06-22T20:00:00.000Z"
      }
    })
  });

  render(<DocumentRowActions document={{ id: "doc_123", displayName: "Contract review", description: null }} />);

  fireEvent.click(screen.getByRole("button", { name: "Open actions for Contract review" }));
  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));

  expect(screen.getByRole("dialog", { name: "Archive document" })).toBeInTheDocument();
  expect(
    screen.getByText(
      "This document will be removed from the default dashboard and Documents list. Its extraction results and review history will stay intact."
    )
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Archive" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action: "archiveDocument" })
    });
  });
  expect(toastSuccessMock).toHaveBeenCalledWith("Document archived.");
  expect(refreshMock).toHaveBeenCalledTimes(1);
});

test("opens the edit dialog without document fields", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        documentId: "doc_123",
        displayName: "Updated document",
        description: null,
        updatedAt: "2026-06-22T20:00:00.000Z"
      }
    })
  });

  render(<DocumentRowActions document={{ id: "doc_123", displayName: "Contract review", description: "Initial note" }} />);

  fireEvent.click(screen.getByRole("button", { name: "Open actions for Contract review" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));

  expect(screen.getByRole("dialog", { name: "Edit document" })).toBeInTheDocument();
  expect(screen.queryByLabelText(/^document/i)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/document type/i)).not.toBeInTheDocument();
  expect(screen.getByLabelText(/^name/i)).toHaveValue("Contract review");
  expect(screen.getByLabelText(/description/i)).toHaveValue("Initial note");

  fireEvent.change(screen.getByLabelText(/^name/i), {
    target: {
      value: "Updated document"
    }
  });
  fireEvent.change(screen.getByLabelText(/description/i), {
    target: {
      value: ""
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        action: "updateDocument",
        displayName: "Updated document",
        description: null
      })
    });
  });
  expect(toastSuccessMock).toHaveBeenCalledWith("Document updated.");
  expect(refreshMock).toHaveBeenCalledTimes(1);
});
