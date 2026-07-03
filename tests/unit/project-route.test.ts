import { PATCH } from "@/app/api/projects/[id]/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";
import { archiveOwnedProject, updateOwnedProject } from "@/lib/services/project-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ProjectSummary } from "@/types/api";

jest.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      json: async () => body
    })
  }
}));

jest.mock("@/lib/env", () => ({
  requireDatabaseUrl: jest.fn()
}));

jest.mock("@/lib/auth/supabase-server", () => ({
  requireCurrentUser: jest.fn()
}));

jest.mock("@/lib/services/project-service", () => ({
  archiveOwnedProject: jest.fn(),
  updateOwnedProject: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const archiveOwnedProjectMock = archiveOwnedProject as jest.MockedFunction<typeof archiveOwnedProject>;
const updateOwnedProjectMock = updateOwnedProject as jest.MockedFunction<typeof updateOwnedProject>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function jsonRequest(body: unknown): Request {
  return {
    json: async () => body
  } as Request;
}

function routeContext(projectId = "project_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: projectId })
  };
}

function buildProjectSummary(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: "project_123",
    name: "10-large-document-near-limit",
    description: "Initial description.",
    documentCount: 0,
    createdAt: "2026-06-23T16:00:00.000Z",
    updatedAt: "2026-06-23T16:20:00.000Z",
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  archiveOwnedProjectMock.mockReset();
  archiveOwnedProjectMock.mockResolvedValue({
    id: "project_123",
    userId: "user_123",
    archivedAt: new Date("2026-06-23T16:30:00.000Z")
  });
  updateOwnedProjectMock.mockReset();
  updateOwnedProjectMock.mockResolvedValue(buildProjectSummary());
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

test("updates an owned project through the project route", async () => {
  updateOwnedProjectMock.mockResolvedValue(buildProjectSummary({
    name: "Updated project",
    description: null
  }));

  const response = await PATCH(
    jsonRequest({
      action: "updateProject",
      name: " Updated project ",
      description: " "
    }),
    routeContext()
  );
  const body = (await response.json()) as { data?: { projectId?: string; name?: string; description?: string | null; updatedAt?: string } };

  expect(response.status).toBe(200);
  expect(updateOwnedProjectMock).toHaveBeenCalledWith("project_123", "user_123", {
    name: "Updated project",
    description: null
  });
  expect(body).toEqual({
    data: {
      projectId: "project_123",
      name: "Updated project",
      description: null,
      updatedAt: "2026-06-23T16:20:00.000Z"
    }
  });
  expect(revalidateWorkspaceViewsMock).toHaveBeenCalledTimes(1);
});

test("archives an owned project through the project route", async () => {
  const response = await PATCH(jsonRequest({ action: "archiveProject" }), routeContext());
  const body = (await response.json()) as { data?: { projectId?: string; archived?: boolean; archivedAt?: string } };

  expect(response.status).toBe(200);
  expect(archiveOwnedProjectMock).toHaveBeenCalledWith("project_123", "user_123");
  expect(body).toEqual({
    data: {
      projectId: "project_123",
      archived: true,
      archivedAt: "2026-06-23T16:30:00.000Z"
    }
  });
  expect(revalidateWorkspaceViewsMock).toHaveBeenCalledTimes(1);
});

test("returns a controlled error for invalid project updates", async () => {
  const response = await PATCH(jsonRequest({ action: "updateProject", name: "" }), routeContext());
  const body = (await response.json()) as { error?: string; code?: string };

  expect(response.status).toBe(400);
  expect(body).toMatchObject({
    error: "Project name is required.",
    code: "BAD_REQUEST"
  });
  expect(updateOwnedProjectMock).not.toHaveBeenCalled();
  expect(archiveOwnedProjectMock).not.toHaveBeenCalled();
});

test("returns a safe route error when project ownership validation fails", async () => {
  updateOwnedProjectMock.mockRejectedValue(new AppError("Project was not found.", "NOT_FOUND", 404));

  const response = await PATCH(jsonRequest({ action: "updateProject", name: "Updated project" }), routeContext());
  const body = (await response.json()) as { error?: string; code?: string };

  expect(response.status).toBe(404);
  expect(body).toMatchObject({
    error: "Project was not found.",
    code: "NOT_FOUND"
  });
  expect(logServerErrorMock).toHaveBeenCalledWith("Project update failed.", expect.any(AppError), {
    projectId: "project_123"
  });
});
