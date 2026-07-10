import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { SourcesPanel } from "@/app/(workspace)/dashboard/projects/[projectId]/page";
import type { ProjectDocumentListItem } from "@/lib/services/document-service";

jest.mock("@/lib/auth/supabase-server", () => ({
  getCurrentUser: jest.fn()
}));

jest.mock("@/lib/auth/user-role", () => ({
  isAppAdmin: jest.fn(() => false)
}));

jest.mock("@/lib/services/checklist-service", () => ({
  getProjectMatrixData: jest.fn(),
  listProjectChecklistRunsForOwnedProject: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  listProjectDocumentSummariesForUser: jest.fn()
}));

jest.mock("@/lib/services/project-service", () => ({
  getOwnedProject: jest.fn(),
  listProjectOptionsForUser: jest.fn()
}));

jest.mock("next/navigation", () => ({
  notFound: jest.fn(),
  redirect: jest.fn(),
  useRouter: () => ({
    prefetch: jest.fn()
  })
}));

jest.mock("@/components/upload-documents-dialog", () => ({
  UploadDocumentsDialog: ({ buttonLabel }: { buttonLabel: string }) => (
    <button type="button">{buttonLabel}</button>
  )
}));

function buildProjectDocument(overrides: Partial<ProjectDocumentListItem> = {}): ProjectDocumentListItem {
  return {
    id: "doc_123",
    fileName: "source.pdf",
    displayName: "Source document",
    status: "EXTRACTED",
    processingState: {
      currentStage: "EMBEDDING_INDEXING",
      stageStatus: "COMPLETED",
      progress: {
        totalChunks: 3,
        indexedChunks: 3,
        pageCount: 2,
        percent: 100
      },
      retryable: false,
      stalled: false,
      message: "Ready",
      stages: []
    },
    updatedAt: "2026-07-10T10:00:00.000Z",
    ...overrides
  };
}

test("keeps the project sources upload control available before the first upload", () => {
  render(
    <SourcesPanel
      defaultProjectId="project_123"
      documents={[]}
      projectName="Deal room"
      projectOptions={[]}
      totalCount={0}
      totalCountExact
    />
  );

  expect(screen.getByRole("button", { name: "Add project sources" })).toBeInTheDocument();
});

test("hides the project sources upload control after documents already exist", () => {
  render(
    <SourcesPanel
      defaultProjectId="project_123"
      documents={[buildProjectDocument()]}
      projectName="Deal room"
      projectOptions={[]}
      totalCount={1}
      totalCountExact
    />
  );

  expect(screen.queryByRole("button", { name: "Add project sources" })).not.toBeInTheDocument();
  expect(screen.getByText("source.pdf")).toBeVisible();
});
