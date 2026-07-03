import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProjectChecklistRunPanel } from "@/components/project-checklist-run-panel";
import type { ProjectChecklistRunDetails, ProjectChecklistRunDocumentDetails } from "@/types/api";

const fetchMock = jest.fn();

function jsonResponse(body: unknown): Response {
  return {
    json: async () => body
  } as Response;
}

function buildProjectRun(overrides: Partial<ProjectChecklistRunDetails> = {}): ProjectChecklistRunDetails {
  const status = overrides.status ?? "RUNNING";
  const runState = overrides.runState ?? (status === "COMPLETED" ? "complete" : status === "FAILED" ? "failed" : "processing");

  return {
    id: "project_run_123",
    projectId: "project_123",
    templateId: "template_123",
    templateKey: "contract_review_standard",
    templateName: "Contract Review - Standard",
    templateVersion: 1,
    status,
    runState,
    failureReason: null,
    totalDocuments: 2,
    completedDocuments: status === "COMPLETED" ? 2 : 1,
    failedDocuments: 0,
    totalQuestions: 4,
    completedQuestions: status === "COMPLETED" ? 4 : 2,
    verifiedFindingCount: status === "COMPLETED" ? 3 : 1,
    missingEvidenceCount: status === "COMPLETED" ? 1 : 0,
    citationSupportRate: status === "COMPLETED" ? 0.75 : 0.5,
    averageConfidence: status === "COMPLETED" ? 0.9 : 0.8,
    startedAt: "2026-06-29T12:00:00.000Z",
    completedAt: status === "COMPLETED" ? "2026-06-29T12:04:00.000Z" : null,
    failedAt: null,
    createdAt: "2026-06-29T12:00:00.000Z",
    updatedAt: status === "COMPLETED" ? "2026-06-29T12:04:00.000Z" : "2026-06-29T12:02:00.000Z",
    documents: [],
    ...overrides
  };
}

function buildProjectRunDocument(overrides: Partial<ProjectChecklistRunDocumentDetails> = {}): ProjectChecklistRunDocumentDetails {
  const status = overrides.status ?? "RUNNING_CHECKLIST";

  return {
    id: "project_run_document_123",
    projectRunId: "project_run_123",
    projectId: "project_123",
    documentId: "doc_123",
    projectDocumentId: "membership_123",
    documentRunId: status === "QUEUED" ? null : "document_run_123",
    status,
    runState: status === "QUEUED" ? "pending" : status === "COMPLETED" ? "complete" : status === "FAILED" ? "failed" : "processing",
    failureReason: null,
    totalQuestions: 2,
    completedQuestions: status === "COMPLETED" ? 2 : 0,
    verifiedFindingCount: status === "COMPLETED" ? 2 : 0,
    missingEvidenceCount: 0,
    citationSupportRate: status === "COMPLETED" ? 1 : null,
    averageConfidence: status === "COMPLETED" ? 0.9 : null,
    startedAt: status === "QUEUED" ? null : "2026-06-29T12:00:00.000Z",
    completedAt: status === "COMPLETED" ? "2026-06-29T12:04:00.000Z" : null,
    failedAt: status === "FAILED" ? "2026-06-29T12:04:00.000Z" : null,
    createdAt: "2026-06-29T12:00:00.000Z",
    updatedAt: "2026-06-29T12:00:00.000Z",
    ...overrides
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-06-29T12:02:30.000Z"));
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({
    data: {
      projectId: "project_123",
      runs: []
    }
  }));
  global.fetch = fetchMock;
});

afterEach(() => {
  jest.useRealTimers();
});

test("disables project checklist runs when the project has no documents", () => {
  render(<ProjectChecklistRunPanel documentCount={0} initialRuns={[]} projectId="project_123" />);

  expect(screen.getByRole("button", { name: "Run checklist for project" })).toBeDisabled();
  expect(screen.getByText("Add at least one project file before running a project checklist.")).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("starts a project checklist run and shows running status", async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        runs: []
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        queued: true,
        reused: false,
        run: buildProjectRun()
      }
    }));

  render(<ProjectChecklistRunPanel documentCount={2} initialRuns={[]} projectId="project_123" />);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/checklist-runs", {
      cache: "no-store",
      method: "GET"
    });
  });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Run checklist for project" }));
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/checklist-runs", {
      body: JSON.stringify({}),
      headers: {
        "Content-Type": "application/json"
      },
      method: "POST"
    });
  });
  await waitFor(() => {
    expect(screen.getAllByText("1/2 documents complete").length).toBeGreaterThan(0);
  });
  expect(screen.getByRole("button", { name: "Checklist running" })).toBeDisabled();
});

test("accepts queued project checklist document snapshots from the start response", async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse({
    data: {
      projectId: "project_123",
      queued: true,
      reused: false,
      run: buildProjectRun({
        runState: "pending",
        totalDocuments: 1,
        completedDocuments: 0,
        totalQuestions: 2,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null,
        documents: [
          buildProjectRunDocument({
            status: "QUEUED"
          })
        ]
      })
    }
  }));

  render(<ProjectChecklistRunPanel documentCount={1} initialRuns={[]} projectId="project_123" refreshOnMount={false} />);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Run checklist for project" }));
  });

  await waitFor(() => {
    expect(screen.getAllByText("Pending 1 document").length).toBeGreaterThan(0);
  });
  expect(screen.getByText("2 planned checks are queued across project documents.")).toBeVisible();
  expect(screen.queryByText("Could not start project checklist run.")).not.toBeInTheDocument();
});

test("polls a running project checklist run until completion", async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        runs: [
          buildProjectRun()
        ]
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        runs: [
          buildProjectRun({
            status: "COMPLETED"
          })
        ]
      }
    }));

  render(<ProjectChecklistRunPanel documentCount={2} initialRuns={[buildProjectRun()]} projectId="project_123" />);

  expect(screen.getAllByText("1/2 documents complete").length).toBeGreaterThan(0);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/checklist-runs", {
      cache: "no-store",
      method: "GET"
    });
  });

  await act(async () => {
    jest.advanceTimersByTime(2500);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/checklist-runs", {
      cache: "no-store",
      method: "GET"
    });
  });
  await waitFor(() => {
    expect(screen.getAllByText("Completed 2/2 documents").length).toBeGreaterThan(0);
  });
  expect(screen.getByRole("button", { name: "Run checklist again" })).toBeEnabled();
});

test("refreshes project checklist run history when remounted from a stale server snapshot", async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse({
    data: {
      projectId: "project_123",
      runs: [
        buildProjectRun({
          status: "COMPLETED"
        })
      ]
    }
  }));

  render(<ProjectChecklistRunPanel documentCount={2} initialRuns={[]} projectId="project_123" />);

  expect(screen.getByText("No project checklist run yet.")).toBeVisible();
  await waitFor(() => {
    expect(screen.getAllByText("Completed 2/2 documents").length).toBeGreaterThan(0);
  });
  expect(screen.queryByText("No project checklist run yet.")).not.toBeInTheDocument();
});

test("shows pending project checklist runs before worker progress", () => {
  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[
      buildProjectRun({
        runState: "pending",
        completedDocuments: 0,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null
      })
    ]}
    projectId="project_123"
  />);

  expect(screen.getByText("Pending")).toBeVisible();
  expect(screen.getAllByText("Pending 2 documents").length).toBeGreaterThan(0);
  expect(screen.getByText("4 planned checks are queued across project documents.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Checklist running" })).toBeDisabled();
});

test("allows retrying a stale pending project checklist run", async () => {
  jest.setSystemTime(new Date("2026-06-29T12:04:30.000Z"));
  const staleRun = buildProjectRun({
    runState: "pending",
    completedDocuments: 0,
    failedDocuments: 0,
    completedQuestions: 0,
    verifiedFindingCount: 0,
    missingEvidenceCount: 0,
    citationSupportRate: null,
    averageConfidence: null,
    updatedAt: "2026-06-29T12:02:00.000Z"
  });

  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        runs: [staleRun]
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        queued: true,
        reused: true,
        run: staleRun
      }
    }));

  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[staleRun]}
    projectId="project_123"
  />);

  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/checklist-runs", {
      cache: "no-store",
      method: "GET"
    });
  });

  const retryButton = screen.getByRole("button", { name: "Retry checklist" });
  expect(retryButton).toBeEnabled();

  await act(async () => {
    fireEvent.click(retryButton);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/checklist-runs", {
      body: JSON.stringify({}),
      headers: {
        "Content-Type": "application/json"
      },
      method: "POST"
    });
  });
});

test("shows partial project checklist runs when some project output was generated", () => {
  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[
      buildProjectRun({
        status: "FAILED",
        runState: "partial",
        failureReason: "1 project checklist member document failed.",
        completedDocuments: 1,
        failedDocuments: 1,
        completedQuestions: 2,
        totalQuestions: 4,
        verifiedFindingCount: 1,
        missingEvidenceCount: 1,
        failedAt: "2026-06-29T12:05:00.000Z",
        updatedAt: "2026-06-29T12:05:00.000Z"
      })
    ]}
    projectId="project_123"
  />);

  expect(screen.getByText("Partial")).toBeVisible();
  expect(screen.getAllByText("Partial: 1/2 documents complete").length).toBeGreaterThan(0);
  expect(screen.getByText("2/4 checks generated before the run stopped. 1 project checklist member document failed.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Run checklist again" })).toBeEnabled();
});
