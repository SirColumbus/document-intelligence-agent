import { DELETE, GET, POST } from "@/app/api/projects/[id]/documents/route";
import { AppError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { logServerError } from "@/lib/server/logger";
import { listProjectDocumentSummariesForUser } from "@/lib/services/document-service";
import { addOwnedDocumentToProject, removeOwnedDocumentFromProject } from "@/lib/services/project-service";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { ProjectDocumentMembership } from "@/lib/services/project-service";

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
  addOwnedDocumentToProject: jest.fn(),
  removeOwnedDocumentFromProject: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  listProjectDocumentSummariesForUser: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const listProjectDocumentSummariesForUserMock = listProjectDocumentSummariesForUser as jest.MockedFunction<typeof listProjectDocumentSummariesForUser>;
const addOwnedDocumentToProjectMock = addOwnedDocumentToProject as jest.MockedFunction<typeof addOwnedDocumentToProject>;
const removeOwnedDocumentFromProjectMock = removeOwnedDocumentFromProject as jest.MockedFunction<typeof removeOwnedDocumentFromProject>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function jsonRequest(body: unknown): Request {
  return {
    json: async () => body
  } as Request;
}

function malformedJsonRequest(): Request {
  return {
    json: async (): Promise<unknown> => {
      throw new SyntaxError("Unexpected end of JSON input");
    }
  } as Request;
}

function routeContext(projectId = "project_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: projectId })
  };
}

function buildMembership(overrides: Partial<ProjectDocumentMembership> = {}): ProjectDocumentMembership {
  return {
    id: "membership_123",
    projectId: "project_123",
    documentId: "doc_123",
    userId: "user_123",
    addedBy: "user_123",
    createdAt: new Date("2026-06-29T12:00:00.000Z"),
    updatedAt: new Date("2026-06-29T12:00:00.000Z"),
    ...overrides
  };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  listProjectDocumentSummariesForUserMock.mockReset();
  listProjectDocumentSummariesForUserMock.mockResolvedValue({
    documents: [],
    totalCount: 0,
    hasNextPage: false,
    totalCountExact: true
  });
  addOwnedDocumentToProjectMock.mockReset();
  addOwnedDocumentToProjectMock.mockResolvedValue(buildMembership());
  removeOwnedDocumentFromProjectMock.mockReset();
  removeOwnedDocumentFromProjectMock.mockResolvedValue(buildMembership());
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("project document membership GET route", () => {
  it("lists the user's project documents with processing readiness state", async () => {
    listProjectDocumentSummariesForUserMock.mockResolvedValue({
      documents: [
        {
          id: "doc_123",
          fileName: "source.pdf",
          displayName: "Source",
          status: "EXTRACTED",
          updatedAt: "2026-06-29T12:00:00.000Z",
          processingState: {
            currentStage: "READY_FOR_CHECKLIST",
            stageStatus: "COMPLETED",
            progress: {
              totalChunks: 2,
              indexedChunks: 2,
              pageCount: 1,
              percent: 100
            },
            retryable: false,
            stalled: false,
            message: "Ready for checklist",
            stages: []
          }
        }
      ],
      totalCount: 1,
      hasNextPage: false,
      totalCountExact: true
    });

    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { data?: { totalCount?: number; documents?: unknown[] } };

    expect(response.status).toBe(200);
    expect(listProjectDocumentSummariesForUserMock).toHaveBeenCalledWith("user_123", "project_123", {
      includeTotalCount: true,
      take: 100
    });
    expect(body.data?.totalCount).toBe(1);
    expect(body.data?.documents).toHaveLength(1);
  });

  it("requires authentication before listing project documents", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await GET({} as Request, routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(listProjectDocumentSummariesForUserMock).not.toHaveBeenCalled();
  });
});

describe("project document membership POST route", () => {
  it("requires authentication before adding project document membership", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await POST(jsonRequest({ documentId: "doc_123" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(removeOwnedDocumentFromProjectMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("adds the user's document to the user's project", async () => {
    const response = await POST(jsonRequest({ documentId: " doc_123 " }), routeContext());
    const body = (await response.json()) as { data?: { membershipId?: string; projectId?: string; documentId?: string; added?: boolean; createdAt?: string } };

    expect(response.status).toBe(200);
    expect(addOwnedDocumentToProjectMock).toHaveBeenCalledWith({
      projectId: "project_123",
      documentId: "doc_123",
      userId: "user_123",
      addedBy: "user_123"
    });
    expect(body).toEqual({
      data: {
        membershipId: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        added: true,
        createdAt: "2026-06-29T12:00:00.000Z"
      }
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("returns a controlled conflict for duplicate membership", async () => {
    addOwnedDocumentToProjectMock.mockRejectedValue(new AppError("Document is already in this project.", "CONFLICT", 409));

    const response = await POST(jsonRequest({ documentId: "doc_123" }), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(409);
    expect(body).toMatchObject({
      error: "Document is already in this project.",
      code: "CONFLICT"
    });
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns a controlled deny response when ownership validation fails", async () => {
    addOwnedDocumentToProjectMock.mockRejectedValue(new AppError("Project document membership was not found.", "NOT_FOUND", 404));

    const response = await POST(jsonRequest({ documentId: "doc_456" }), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(404);
    expect(body).toMatchObject({
      error: "Project document membership was not found.",
      code: "NOT_FOUND"
    });
    expect(logServerErrorMock).toHaveBeenCalledWith("Project document membership add failed.", expect.any(AppError), {
      projectId: "project_123"
    });
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns a controlled error for malformed add request JSON", async () => {
    const response = await POST(malformedJsonRequest(), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Project document membership request body must be valid JSON.",
      code: "BAD_REQUEST"
    });
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(removeOwnedDocumentFromProjectMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns a controlled error for invalid add payloads", async () => {
    const response = await POST(jsonRequest({ documentId: "" }), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Document id is required.",
      code: "BAD_REQUEST"
    });
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(removeOwnedDocumentFromProjectMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });
});

describe("project document membership DELETE route", () => {
  it("requires authentication before removing project document membership", async () => {
    requireCurrentUserMock.mockRejectedValue(new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401));

    const response = await DELETE(jsonRequest({ documentId: "doc_123" }), routeContext());
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(401);
    expect(body.code).toBe("UNAUTHORIZED");
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(removeOwnedDocumentFromProjectMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("removes only the project document membership", async () => {
    const response = await DELETE(jsonRequest({ documentId: "doc_123" }), routeContext());
    const body = (await response.json()) as { data?: { membershipId?: string; projectId?: string; documentId?: string; removed?: boolean } };

    expect(response.status).toBe(200);
    expect(removeOwnedDocumentFromProjectMock).toHaveBeenCalledWith({
      projectId: "project_123",
      documentId: "doc_123",
      userId: "user_123"
    });
    expect(body).toEqual({
      data: {
        membershipId: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        removed: true
      }
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("returns a controlled deny response when removing a non-owned membership", async () => {
    removeOwnedDocumentFromProjectMock.mockRejectedValue(new AppError("Project document membership was not found.", "NOT_FOUND", 404));

    const response = await DELETE(jsonRequest({ documentId: "doc_456" }), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(404);
    expect(body).toMatchObject({
      error: "Project document membership was not found.",
      code: "NOT_FOUND"
    });
    expect(logServerErrorMock).toHaveBeenCalledWith("Project document membership remove failed.", expect.any(AppError), {
      projectId: "project_123"
    });
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns a controlled error for malformed remove request JSON", async () => {
    const response = await DELETE(malformedJsonRequest(), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Project document membership request body must be valid JSON.",
      code: "BAD_REQUEST"
    });
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(removeOwnedDocumentFromProjectMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });

  it("returns a controlled error for invalid remove payloads", async () => {
    const response = await DELETE(jsonRequest({}), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Document id is required.",
      code: "BAD_REQUEST"
    });
    expect(addOwnedDocumentToProjectMock).not.toHaveBeenCalled();
    expect(removeOwnedDocumentFromProjectMock).not.toHaveBeenCalled();
    expect(revalidateWorkspaceViewsMock).not.toHaveBeenCalled();
  });
});
