import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProjectCardActions } from "@/components/project-card-actions";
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

test("shows only edit and archive project actions", () => {
  render(<ProjectCardActions project={{ id: "project_123", name: "10-large-document-near-limit", description: null }} />);

  fireEvent.click(screen.getByRole("button", { name: "Open actions for 10-large-document-near-limit" }));

  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Star" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
});

test("shows edit and archive actions from the inline project detail trigger", () => {
  render(<ProjectCardActions project={{ id: "project_123", name: "Project Alpha", description: null }} variant="inline" />);

  fireEvent.click(screen.getByRole("button", { name: "Open actions for Project Alpha" }));

  expect(screen.getByRole("menu", { name: "Actions for Project Alpha" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Archive" })).toBeInTheDocument();
});

test("opens the edit dialog and updates project details", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        projectId: "project_123",
        name: "Updated project",
        description: null,
        updatedAt: "2026-06-23T16:20:00.000Z"
      }
    })
  });

  render(
    <ProjectCardActions
      project={{
        id: "project_123",
        name: "10-large-document-near-limit",
        description: "Initial project description."
      }}
    />
  );

  fireEvent.click(screen.getByRole("button", { name: "Open actions for 10-large-document-near-limit" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));

  expect(screen.getByRole("dialog", { name: "Edit details" })).toBeInTheDocument();
  expect(screen.getByLabelText("Name")).toHaveValue("10-large-document-near-limit");
  expect(screen.getByLabelText("Description")).toHaveValue("Initial project description.");

  fireEvent.change(screen.getByLabelText("Name"), {
    target: {
      value: "Updated project"
    }
  });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: {
      value: ""
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        action: "updateProject",
        name: "Updated project",
        description: null
      })
    });
  });
  expect(toastSuccessMock).toHaveBeenCalledWith("Project updated.");
  expect(refreshMock).toHaveBeenCalledTimes(1);
});

test("opens archive confirmation and archives the project", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        projectId: "project_123",
        archived: true,
        archivedAt: "2026-06-23T16:20:00.000Z"
      }
    })
  });

  render(<ProjectCardActions project={{ id: "project_123", name: "10-large-document-near-limit", description: null }} />);

  fireEvent.click(screen.getByRole("button", { name: "Open actions for 10-large-document-near-limit" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));

  expect(screen.getByRole("dialog", { name: "Archive project" })).toBeInTheDocument();
  expect(screen.getByText("Are you sure you want to archive 10-large-document-near-limit?")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Archive" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action: "archiveProject" })
    });
  });
  expect(toastSuccessMock).toHaveBeenCalledWith("Project archived.");
  expect(refreshMock).toHaveBeenCalledTimes(1);
});
