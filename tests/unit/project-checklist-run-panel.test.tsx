import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProjectChecklistRunPanel } from "@/components/project-checklist-run-panel";
import type { ProjectChecklistRunDetails, ProjectChecklistRunDocumentDetails, ProjectChecklistRunTimingResponse } from "@/types/api";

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
    fileName: "master-services-agreement.pdf",
    displayName: "Master Services Agreement.pdf",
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

function buildProjectTiming(overrides: Partial<ProjectChecklistRunTimingResponse> = {}): ProjectChecklistRunTimingResponse {
  return {
    projectId: "project_123",
    totalDocuments: 2,
    completedDocuments: 1,
    failedDocuments: 0,
    runId: "project_run_123",
    status: "RUNNING",
    startedAt: "2026-06-29T12:00:00.000Z",
    completedAt: null,
    failedAt: null,
    runElapsedMs: 150_000,
    recordedDurationMs: 2_700,
    phaseCount: 3,
    runningPhaseCount: 0,
    completedPhaseCount: 3,
    failedPhaseCount: 0,
    waterfall: [
      {
        id: "timing_capacity",
        phaseType: "CHECKLIST_RUN",
        phaseName: "provider_slot_wait",
        status: "COMPLETED",
        startedAt: "2026-06-29T12:00:00.000Z",
        completedAt: "2026-06-29T12:00:00.700Z",
        failedAt: null,
        projectRunDocumentId: null,
        durationMs: 700,
        inputCount: null,
        outputCount: null,
        cacheCreationInputTokens: null,
        cacheReadInputTokens: null,
        estimatedCostUsd: null,
        retrievedChunkCount: null,
        citationCount: null,
        findingCount: null,
        documentCount: null,
        questionCount: null,
        provider: "anthropic",
        model: "claude-test",
        errorClass: null,
        errorCode: null
      },
      {
        id: "timing_latency",
        phaseType: "CHECKLIST_RUN",
        phaseName: "provider_latency",
        status: "COMPLETED",
        startedAt: "2026-06-29T12:00:00.700Z",
        completedAt: "2026-06-29T12:00:02.700Z",
        failedAt: null,
        projectRunDocumentId: null,
        durationMs: 2_000,
        inputCount: 1_200,
        outputCount: 180,
        cacheCreationInputTokens: 400,
        cacheReadInputTokens: 300,
        estimatedCostUsd: 0.00804,
        retrievedChunkCount: null,
        citationCount: null,
        findingCount: null,
        documentCount: null,
        questionCount: null,
        provider: "anthropic",
        model: "claude-test",
        errorClass: null,
        errorCode: null
      },
      {
        id: "timing_retries",
        phaseType: "CHECKLIST_RUN",
        phaseName: "provider_retry_count",
        status: "COMPLETED",
        startedAt: "2026-06-29T12:00:02.700Z",
        completedAt: "2026-06-29T12:00:02.700Z",
        failedAt: null,
        projectRunDocumentId: null,
        durationMs: 0,
        inputCount: 1,
        outputCount: null,
        cacheCreationInputTokens: null,
        cacheReadInputTokens: null,
        estimatedCostUsd: null,
        retrievedChunkCount: null,
        citationCount: null,
        findingCount: null,
        documentCount: null,
        questionCount: null,
        provider: "anthropic",
        model: "claude-test",
        errorClass: null,
        errorCode: null
      }
    ],
    ...overrides
  };
}

function buildProjectDocumentListResponse(input: {
  totalCount?: number;
  documents: Array<{
    id: string;
    displayName?: string;
    fileName?: string;
    status: string;
    currentStage?: string;
    stageStatus?: string;
    stalled?: boolean;
    message?: string;
    totalChunks: number;
    indexedChunks: number;
    pageCount?: number | null;
    percent?: number;
  }>;
}): { data: { documents: Array<{
  id: string;
  displayName: string;
  fileName: string;
  status: string;
  processingState: {
    currentStage: string;
    stageStatus: string;
    stalled: boolean;
    message: string;
    progress: {
      totalChunks: number;
      indexedChunks: number;
      pageCount: number | null;
      percent: number;
    };
  };
}>; totalCount: number } } {
  return {
    data: {
      documents: input.documents.map((document) => ({
        id: document.id,
        displayName: document.displayName ?? `${document.id}.pdf`,
        fileName: document.fileName ?? `${document.id}.pdf`,
        status: document.status,
        processingState: {
          currentStage: document.currentStage ?? "EMBEDDING_INDEXING",
          stageStatus: document.stageStatus ?? "RUNNING",
          stalled: document.stalled ?? false,
          message: document.message ?? "Document processing is running.",
          progress: {
            totalChunks: document.totalChunks,
            indexedChunks: document.indexedChunks,
            pageCount: document.pageCount ?? null,
            percent: document.percent ?? (document.totalChunks > 0 ? Math.round((document.indexedChunks / document.totalChunks) * 100) : 0)
          }
        }
      })),
      totalCount: input.totalCount ?? input.documents.length
    }
  };
}

function setDocumentVisibility(visibilityState: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: visibilityState
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-06-29T12:02:30.000Z"));
  fetchMock.mockReset();
  fetchMock.mockImplementation((url: string) => {
    if (url.includes("/timing")) {
      return Promise.resolve(jsonResponse({
        data: buildProjectTiming()
      }));
    }

    return Promise.resolve(jsonResponse({
      data: {
        projectId: "project_123",
        runs: []
      }
    }));
  });
  global.fetch = fetchMock;
  setDocumentVisibility("visible");
});

afterEach(() => {
  setDocumentVisibility("visible");
  jest.useRealTimers();
});

test("disables project checklist runs when the project has no documents", () => {
  render(<ProjectChecklistRunPanel documentCount={0} initialRuns={[]} projectId="project_123" />);

  expect(screen.getByRole("button", { name: "Run checklist for project" })).toBeDisabled();
  expect(screen.getByText("Add at least one project file before running a project checklist.")).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("refreshes document readiness and unlocks project checklist runs after indexing completes", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (url.includes("/documents")) {
      return Promise.resolve(jsonResponse(buildProjectDocumentListResponse({
        documents: [
          {
            id: "doc_123",
            status: "EXTRACTED",
            totalChunks: 2,
            indexedChunks: 2
          },
          {
            id: "doc_456",
            status: "EXTRACTED",
            totalChunks: 1,
            indexedChunks: 1
          }
        ]
      })));
    }

    return Promise.resolve(jsonResponse({
      data: {
        projectId: "project_123",
        runs: []
      }
    }));
  });

  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[]}
    notReadyDocumentCount={1}
    projectId="project_123"
    refreshOnMount={false}
  />);

  const button = screen.getByRole("button", { name: "Run checklist for project" });
  expect(button).toBeDisabled();
  expect(screen.getByText("Waiting for extraction, chunking, and indexing.")).toBeVisible();

  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });

  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Run checklist for project" })).toBeEnabled();
  });
  expect(screen.queryByText("Waiting for extraction, chunking, and indexing.")).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/documents", {
    cache: "no-store",
    method: "GET",
    signal: undefined
  });
});

test("shows per-document readiness while project documents are still processing", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (url.includes("/documents")) {
      return Promise.resolve(jsonResponse(buildProjectDocumentListResponse({
        documents: [
          {
            id: "doc_123",
            displayName: "Master Services Agreement.pdf",
            status: "PROCESSING",
            currentStage: "EMBEDDING_INDEXING",
            totalChunks: 47,
            indexedChunks: 18,
            percent: 38
          },
          {
            id: "doc_456",
            displayName: "Lease Addendum.pdf",
            status: "EXTRACTED",
            currentStage: "READY_FOR_CHECKLIST",
            stageStatus: "COMPLETED",
            totalChunks: 12,
            indexedChunks: 12,
            percent: 100
          }
        ]
      })));
    }

    return Promise.resolve(jsonResponse({
      data: {
        projectId: "project_123",
        runs: []
      }
    }));
  });

  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[]}
    notReadyDocumentCount={1}
    projectId="project_123"
    refreshOnMount={false}
  />);

  expect(screen.getByText("Loading document status...")).toBeVisible();

  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });

  await waitFor(() => {
    expect(screen.getByText("Master Services Agreement.pdf")).toBeVisible();
  });
  expect(screen.getByText("Preparing documents")).toBeVisible();
  expect(screen.getByText("Waiting for extraction, chunking, and indexing.")).toBeVisible();
  const progressBar = screen.getByRole("progressbar", { name: "Document preparation progress" });
  expect(progressBar).toHaveAttribute("aria-valuenow", "38");
  expect(progressBar.firstElementChild).toHaveStyle({ width: "38%" });
  expect(screen.getByText("Indexing - 18/47 chunks indexed")).toBeVisible();
  expect(screen.queryByText("Lease Addendum.pdf")).not.toBeInTheDocument();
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

test("clears a stale start error when run history shows the project run was created", async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      error: "Something went wrong. Please try again.",
      code: "INTERNAL_ERROR"
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        runs: [
          buildProjectRun()
        ]
      }
    }));

  render(<ProjectChecklistRunPanel documentCount={2} initialRuns={[]} projectId="project_123" refreshOnMount={false} />);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Run checklist for project" }));
  });

  await waitFor(() => {
    expect(screen.getAllByText("1/2 documents complete").length).toBeGreaterThan(0);
  });
  expect(screen.queryByText("Something went wrong. Please try again.")).not.toBeInTheDocument();
});

test("keeps a start error when run history does not show a created project run", async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      error: "Something went wrong. Please try again.",
      code: "INTERNAL_ERROR"
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        runs: []
      }
    }));

  render(<ProjectChecklistRunPanel documentCount={2} initialRuns={[]} projectId="project_123" refreshOnMount={false} />);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Run checklist for project" }));
  });

  await waitFor(() => {
    expect(screen.getByText("Something went wrong. Please try again.")).toBeVisible();
  });
  expect(screen.getByText("No project checklist run yet.")).toBeVisible();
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
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("2 planned checks are queued across project documents.")).toBeVisible();
  expect(screen.queryByText("Could not start project checklist run.")).not.toBeInTheDocument();
});

test("shows per-document progress and model timing when timing data is available", async () => {
  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[
      buildProjectRun({
        documents: [
          buildProjectRunDocument({
            status: "STARTING_CHECKLIST"
          }),
          buildProjectRunDocument({
            id: "project_run_document_456",
            documentId: "doc_456",
            fileName: "renewal-addendum.pdf",
            displayName: "Renewal Addendum.pdf",
            status: "COMPLETED"
          })
        ]
      })
    ]}
    projectId="project_123"
    refreshOnMount={false}
    showOperationalTelemetry
  />);

  expect(screen.getByText("Master Services Agreement.pdf")).toBeVisible();
  expect(screen.getByText("Starting checklist")).toBeVisible();
  expect(screen.getByText("Renewal Addendum.pdf")).toBeVisible();
  expect(screen.getByText("2/2 checks complete")).toBeVisible();

  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  await waitFor(() => {
    expect(screen.getByText("Model capacity: 700ms")).toBeVisible();
  });
  expect(screen.getByText("Model latency: 2.0s")).toBeVisible();
  expect(screen.getByText("Retries: 1")).toBeVisible();
});

test("hides operational model timing from non-admin users", async () => {
  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[
      buildProjectRun({
        documents: [
          buildProjectRunDocument({ status: "COMPLETED" })
        ]
      })
    ]}
    projectId="project_123"
    refreshOnMount={false}
  />);

  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });

  expect(screen.queryByText(/Model latency:/)).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/timing"), expect.anything());
});

test("shows active backend phase before checklist findings are persisted", async () => {
  const runningTiming = buildProjectTiming();
  const modelTiming = runningTiming.waterfall[1]!;
  fetchMock.mockImplementation((url: string) => {
    if (url.includes("/timing")) {
      return Promise.resolve(jsonResponse({
        data: buildProjectTiming({
          waterfall: [
            {
              ...modelTiming,
              id: "timing_model_running",
              phaseName: "provider_latency",
              status: "RUNNING",
              projectRunDocumentId: "project_run_document_123",
              completedAt: null,
              durationMs: null
            }
          ]
        })
      }));
    }

    return Promise.resolve(jsonResponse({
      data: {
        projectId: "project_123",
        runs: [
          buildProjectRun({
            documents: [
              buildProjectRunDocument({
                completedQuestions: 0,
                status: "RUNNING_CHECKLIST"
              })
            ]
          })
        ]
      }
    }));
  });

  render(<ProjectChecklistRunPanel
    documentCount={1}
    initialRuns={[
      buildProjectRun({
        completedDocuments: 0,
        completedQuestions: 0,
        documents: [
          buildProjectRunDocument({
            completedQuestions: 0,
            status: "RUNNING_CHECKLIST"
          })
        ]
      })
    ]}
    projectId="project_123"
    refreshOnMount={false}
    showOperationalTelemetry
  />);

  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });

  await waitFor(() => {
    expect(screen.getAllByText("Analyzing with model").length).toBeGreaterThan(0);
  });
  expect(screen.queryByText("0/2 checks persisted")).not.toBeInTheDocument();
});

test("does not crash when a stale project run snapshot has no document names", () => {
  const staleDocument = buildProjectRunDocument({
    status: "STARTING_CHECKLIST"
  }) as Partial<ProjectChecklistRunDocumentDetails>;
  delete staleDocument.displayName;
  delete staleDocument.fileName;

  render(<ProjectChecklistRunPanel
    documentCount={1}
    initialRuns={[
      buildProjectRun({
        documents: [staleDocument as ProjectChecklistRunDocumentDetails]
      })
    ]}
    projectId="project_123"
    refreshOnMount={false}
  />);

  expect(screen.getByText("Document 1")).toBeVisible();
  expect(screen.getByText("Starting checklist")).toBeVisible();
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

test("keeps running project checklist polling on a short capped interval", async () => {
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

  render(<ProjectChecklistRunPanel
    documentCount={2}
    initialRuns={[buildProjectRun()]}
    projectId="project_123"
    refreshOnMount={false}
  />);

  await act(async () => {
    jest.advanceTimersByTime(1499);
  });

  expect(fetchMock).not.toHaveBeenCalled();

  await act(async () => {
    jest.advanceTimersByTime(1);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  await act(async () => {
    jest.advanceTimersByTime(2999);
  });

  expect(fetchMock).toHaveBeenCalledTimes(1);

  await act(async () => {
    jest.advanceTimersByTime(1);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2);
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
