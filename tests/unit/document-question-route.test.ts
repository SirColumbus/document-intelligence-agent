import { POST } from "@/app/api/documents/[id]/questions/route";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { askDocumentQuestion } from "@/lib/services/agent-question-service";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";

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

jest.mock("@/lib/services/agent-question-service", () => ({
  askDocumentQuestion: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

jest.mock("@/lib/workspace-cache", () => ({
  revalidateWorkspaceViews: jest.fn()
}));

const requireCurrentUserMock = requireCurrentUser as jest.MockedFunction<typeof requireCurrentUser>;
const askDocumentQuestionMock = askDocumentQuestion as jest.MockedFunction<typeof askDocumentQuestion>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;
const revalidateWorkspaceViewsMock = revalidateWorkspaceViews as jest.MockedFunction<typeof revalidateWorkspaceViews>;

function routeContext(documentId = "doc_123"): { params: Promise<{ id: string }> } {
  return {
    params: Promise.resolve({ id: documentId })
  };
}

function jsonRequest(body: unknown): Request {
  return {
    json: async () => body
  } as Request;
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
  requireCurrentUserMock.mockResolvedValue({ id: "user_123", email: "owner@example.com" });
  askDocumentQuestionMock.mockReset();
  askDocumentQuestionMock.mockResolvedValue({
    documentId: "doc_123",
    conversationId: "conversation_123",
    userMessage: {
      id: "message_user",
      role: "user",
      content: "What is the governing law?",
      createdAt: "2026-06-18T12:00:00.000Z",
      citations: []
    },
    assistantMessage: {
      id: "message_agent",
      role: "assistant",
      content: "The agreement is governed by New York law.",
      createdAt: "2026-06-18T12:00:01.000Z",
      citations: [
        {
          id: "citation_1",
          chunkId: "chunk_1",
          citationIndex: 1,
          quotedText: "governed by New York law",
          pageNumber: 2,
          section: "Passage 3",
          chunkPosition: 2,
          relevanceScore: 0.87
        }
      ]
    }
  });
  logServerErrorMock.mockReset();
  revalidateWorkspaceViewsMock.mockReset();
});

describe("document question route", () => {
  it("validates, scopes to the current user, and returns persisted cited messages", async () => {
    const response = await POST(jsonRequest({ question: "  What is the governing law?  " }), routeContext());
    const body = (await response.json()) as { data?: { conversationId?: string } };

    expect(response.status).toBe(200);
    expect(body.data?.conversationId).toBe("conversation_123");
    expect(askDocumentQuestionMock).toHaveBeenCalledWith({
      documentId: "doc_123",
      userId: "user_123",
      question: "What is the governing law?"
    });
    expect(revalidateWorkspaceViewsMock).toHaveBeenCalledWith("doc_123");
  });

  it("rejects missing questions before auth or service calls", async () => {
    const response = await POST(jsonRequest({ question: "   " }), routeContext());
    const body = (await response.json()) as { error?: string; code?: string };

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      error: "Question is required.",
      code: "BAD_REQUEST"
    });
    expect(requireCurrentUserMock).not.toHaveBeenCalled();
    expect(askDocumentQuestionMock).not.toHaveBeenCalled();
  });
});
