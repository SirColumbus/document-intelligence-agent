import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import DocumentsLoading from "@/app/(workspace)/dashboard/documents/loading";
import { DocumentsTable } from "@/app/(workspace)/dashboard/documents/page";
import { clearDocumentIntentPrefetchCache } from "@/components/document-intent-link";
import { listDocumentTableSummariesForUser } from "@/lib/services/document-service";
import type { DocumentSummary } from "@/types/api";

const mockPrefetch = jest.fn();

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
    prefetch: mockPrefetch,
    push: jest.fn(),
    refresh: jest.fn()
  })
}));

jest.mock("@/lib/services/document-service", () => ({
  listDocumentTableSummariesForUser: jest.fn()
}));

const listDocumentTableSummariesForUserMock = listDocumentTableSummariesForUser as jest.MockedFunction<
  typeof listDocumentTableSummariesForUser
>;

const tableState = {
  query: "",
  created: "all",
  status: "all",
  after: null,
  before: null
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
  listDocumentTableSummariesForUserMock.mockReset();
  mockPrefetch.mockReset();
  clearDocumentIntentPrefetchCache();
});

test("renders the documents loading state", () => {
  render(<DocumentsLoading />);

  expect(screen.getByLabelText("Loading documents")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Documents" })).toBeInTheDocument();
  expect(screen.getByText("Upload and manage source documents.")).toBeInTheDocument();
  expect(screen.queryByText("Pipelines")).not.toBeInTheDocument();
});

test("renders the empty documents state with upload copy", async () => {
  listDocumentTableSummariesForUserMock.mockResolvedValue({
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
  expect(listDocumentTableSummariesForUserMock).toHaveBeenCalledWith("user_123", {
    query: "",
    createdFrom: null,
    status: null,
    after: null,
    before: null,
    take: 12,
    includeTotalCount: false
  });
});

test("links document rows to the canonical document detail route", async () => {
  listDocumentTableSummariesForUserMock.mockResolvedValue({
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

test("allows visible document detail routes to prefetch and still dedupes user intent prefetch", async () => {
  listDocumentTableSummariesForUserMock.mockResolvedValue({
    documents: [
      buildDocumentSummary({ id: "doc_intent_1", displayName: "Intent one" }),
      buildDocumentSummary({ id: "doc_intent_2", displayName: "Intent two" })
    ],
    totalCount: 2,
    hasNextPage: false,
    totalCountExact: true
  });

  render(await DocumentsTable({
    state: tableState,
    userId: "user_123"
  }));

  const firstDocumentLinks = screen.getAllByRole("link", { name: "Open Intent one" });
  const secondDocumentLinks = screen.getAllByRole("link", { name: "Open Intent two" });

  expect(firstDocumentLinks[0]).toHaveAttribute("data-prefetch", "true");
  expect(secondDocumentLinks[0]).toHaveAttribute("data-prefetch", "true");
  expect(mockPrefetch).not.toHaveBeenCalled();

  fireEvent.pointerEnter(firstDocumentLinks[0]);
  fireEvent.focus(firstDocumentLinks[1]);
  fireEvent.pointerEnter(secondDocumentLinks[0]);

  expect(mockPrefetch).toHaveBeenCalledTimes(2);
  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/documents/doc_intent_1");
  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/documents/doc_intent_2");
});

test("paginates documents in groups of twelve while preserving active filters", async () => {
  const previousCursor = "eyJ2IjoxLCJjcmVhdGVkQXQiOiIyMDI2LTA2LTE3VDEwOjAwOjAwLjAwMFoiLCJpZCI6ImRvY18wMDEifQ";
  const nextCursor = "eyJ2IjoxLCJjcmVhdGVkQXQiOiIyMDI2LTA2LTE3VDA5OjAwOjAwLjAwMFoiLCJpZCI6ImRvY18wMTIifQ";

  listDocumentTableSummariesForUserMock.mockResolvedValue({
    documents: [buildDocumentSummary()],
    totalCount: 25,
    hasPreviousPage: true,
    hasNextPage: true,
    totalCountExact: false,
    previousCursor,
    nextCursor
  });

  render(await DocumentsTable({
    state: {
      query: "invoice",
      created: "7d",
      status: "FAILED",
      after: "current_cursor",
      before: null
    },
    userId: "user_123"
  }));

  expect(listDocumentTableSummariesForUserMock).toHaveBeenCalledWith("user_123", {
    query: "invoice",
    createdFrom: expect.any(Date),
    status: "FAILED",
    after: "current_cursor",
    before: null,
    take: 12,
    includeTotalCount: false
  });
  expect(screen.getByRole("link", { name: "Previous page" })).toHaveAttribute(
    "href",
    `/dashboard/documents?q=invoice&created=7d&status=FAILED&before=${previousCursor}`
  );
  expect(screen.getByRole("link", { name: "Next page" })).toHaveAttribute(
    "href",
    `/dashboard/documents?q=invoice&created=7d&status=FAILED&after=${nextCursor}`
  );
});
