import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProjectDocumentMembershipActions } from "@/components/project-document-membership-actions";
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
  global.fetch = fetchMock as unknown as typeof fetch;
});

test("removes a document from the project through the membership route", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        membershipId: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        removed: true
      }
    })
  });

  render(
    <ProjectDocumentMembershipActions
      documentId="doc_123"
      documentName="03-asset-purchase-adversarial"
      projectId="project_123"
    />
  );

  fireEvent.click(screen.getByRole("button", { name: "Open actions for 03-asset-purchase-adversarial" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Remove from project" }));

  expect(screen.getByRole("dialog", { name: "Remove source" })).toBeInTheDocument();
  expect(screen.getByText("Remove 03-asset-purchase-adversarial from this project? The document stays in your library.")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/documents", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ documentId: "doc_123" })
    });
  });
  expect(toastSuccessMock).toHaveBeenCalledWith("Document removed from project.");
  expect(refreshMock).toHaveBeenCalledTimes(1);
});

test("shows the route error when project document membership removal fails", async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    json: async () => ({
      error: "Project document membership was not found.",
      code: "NOT_FOUND"
    })
  });

  render(
    <ProjectDocumentMembershipActions
      documentId="doc_456"
      documentName="Other source"
      projectId="project_123"
    />
  );

  fireEvent.click(screen.getByRole("button", { name: "Open actions for Other source" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Remove from project" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));

  await waitFor(() => {
    expect(toastErrorMock).toHaveBeenCalledWith("Project document membership was not found.");
  });
  expect(refreshMock).not.toHaveBeenCalled();
});
