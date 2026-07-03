import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import DocumentsLoading from "@/app/(workspace)/dashboard/documents/loading";
import { DocumentsTable } from "@/app/(workspace)/dashboard/documents/page";
import { listDocumentSummariesForUser } from "@/lib/services/document-service";
import type { DocumentSummary } from "@/types/api";

jest.mock("next/link", () => ({
  __esModule: true,
  default: function MockLink(
    props: import("react").AnchorHTMLAttributes<HTMLAnchorElement> & {
      href: string;
      prefetch?: boolean;
    }
  ): JSX.Element {
    const { children, href, prefetch, ...anchorProps } = props;

    return (
      <a href={href} data-prefetch={String(prefetch)} {...anchorProps}>
        {children}
      </a>
    );
  }
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    prefetch: jest.fn(),
    push: jest.fn(),
    refresh: jest.fn()
  })
}));

jest.mock("@/lib/services/document-service", () => ({
  listDocumentSummariesForUser: jest.fn()
}));

const listDocumentSummariesForUserMock = listDocumentSummariesForUser as jest.MockedFunction<typeof listDocumentSummariesForUser>;

const tableState = {
  query: "",
  created: "all",
  status: "all",
  currentPage: 1
} as const;

function buildDocumentSummary(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: "doc_123",
    fileName: "contract.pdf",
    displayName: "Contract review",
    description: null,
    project: null,
    documentType: "CONTRACT",
    status: "EXTRACTED",
    processingRunId: null,
    uploadDate: "2026-06-17T10:00:00.000Z",
    updatedAt: "2026-06-17T10:15:00.000Z",
    artifactCount: 0,
    failureReason: null,
    processingState: {
      currentStage: "READY_FOR_CHECKLIST",
      stageStatus: "COMPLETED",
      progress: {
        totalChunks: 4,
        indexedChunks: 4,
        pageCount: 2,
        percent: 100
      },
      retryable: false,
      stalled: false,
      message: "Ready for checklist",
      stages: []
    },
    ...overrides
  };
}

beforeEach(() => {
  listDocumentSummariesForUserMock.mockReset();
});

test("renders the documents loading state", () => {
  render(<DocumentsLoading />);

  expect(screen.getByLabelText("Loading documents")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Documents" })).toBeInTheDocument();
  expect(screen.getByText("Upload and manage source documents.")).toBeInTheDocument();
  expect(screen.queryByText("Pipelines")).not.toBeInTheDocument();
});

test("renders the empty documents state with upload copy", async () => {
  listDocumentSummariesForUserMock.mockResolvedValue({
    documents: [],
    totalCount: 0,
    hasNextPage: false,
    totalCountExact: true
  });

  render(await DocumentsTable({
    state: tableState,
    userId: "user_123"
  }));

  expect(screen.getByText("No documents yet")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upload documents" })).toBeInTheDocument();
  expect(listDocumentSummariesForUserMock).toHaveBeenCalledWith("user_123", {
    query: "",
    createdFrom: null,
    status: null,
    skip: 0,
    take: 50,
    includeTotalCount: false
  });
});

test("links document rows to the canonical document detail route", async () => {
  listDocumentSummariesForUserMock.mockResolvedValue({
    documents: [buildDocumentSummary()],
    totalCount: 1,
    hasNextPage: false,
    totalCountExact: true
  });

  render(await DocumentsTable({
    state: tableState,
    userId: "user_123"
  }));

  expect(screen.getAllByRole("link", { name: "Open Contract review" })[0]).toHaveAttribute("href", "/dashboard/documents/doc_123");
});
