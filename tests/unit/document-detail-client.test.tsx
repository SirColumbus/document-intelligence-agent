import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentDetailClient } from "@/app/(workspace)/documents/[id]/document-detail-client";
import type {
  ChecklistFindingCitationsResponse,
  ChecklistFindingDetails,
  ChecklistFindingListResponse,
  ChecklistRunDetails,
  ChecklistRunSummary,
  DocumentDetails,
  DocumentWorkspaceStatus,
  LatestChecklistRunSummaryResponse,
  LatestChecklistRunWorkspaceResponse,
  QueueHealthResponse
} from "@/types/api";
import { toast } from "sonner";

const pushMock = jest.fn();
const refreshMock = jest.fn();
const fetchMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock
  })
}));

jest.mock("sonner", () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn()
  }
}));

const mockToastSuccess = toast.success as jest.MockedFunction<typeof toast.success>;

function buildChecklistFinding(overrides: Partial<ChecklistFindingDetails> = {}): ChecklistFindingDetails {
  return {
    id: "finding_1",
    questionId: "question_1",
    questionKey: "governing_law",
    questionLabel: "Persisted Governing Law",
    questionPrompt: "Identify governing law.",
    questionPosition: 1,
    status: "FOUND",
    executionStatus: "COMPLETED",
    riskLevel: "NONE",
    answer: "The agreement is governed by New York law.",
    rationale: "The governing law clause names New York.",
    confidence: 0.94,
    citationQuoteVerified: true,
    evidenceMissing: false,
    qualityIssues: [],
    reviewerStatus: "PENDING",
    reviewerNote: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: "2026-06-17T10:03:00.000Z",
    updatedAt: "2026-06-17T10:03:00.000Z",
    citations: [
      {
        id: "finding_citation_1",
        chunkId: "chunk_1",
        citationIndex: 1,
        quotedText: "This Agreement shall be governed by New York law.",
        pageNumber: 4,
        section: "Governing Law",
        chunkPosition: 12,
        relevanceScore: 0.91,
        verified: true
      }
    ],
    ...overrides
  };
}

function buildChecklistRun(overrides: Partial<ChecklistRunDetails> = {}): ChecklistRunDetails {
  const findings = overrides.findings ?? [
    buildChecklistFinding(),
    buildChecklistFinding({
      id: "finding_2",
      questionId: "question_2",
      questionKey: "cross_default",
      questionLabel: "Persisted Cross-Default",
      questionPrompt: "Identify cross-default terms.",
      questionPosition: 2,
      status: "AT_RISK",
      riskLevel: "HIGH",
      answer: "Cross-default is triggered above $500,000.",
      rationale: "The threshold is low for the facility size.",
      confidence: 0.88,
      citations: [
        {
          id: "finding_citation_2",
          chunkId: "chunk_2",
          citationIndex: 1,
          quotedText: "Indebtedness in excess of $500,000",
          pageNumber: 12,
          section: "Events of Default",
          chunkPosition: 36,
          relevanceScore: 0.89,
          verified: true
        }
      ]
    })
  ];

  return {
    id: "run_123",
    documentId: "doc_123",
    templateId: "template_123",
    templateKey: "contract_review_standard",
    templateName: "Contract Review - Standard",
    templateVersion: 1,
    status: "COMPLETED",
    failureReason: null,
    totalQuestions: findings.length,
    completedQuestions: findings.length,
    verifiedFindingCount: findings.filter((finding) => finding.citations.length > 0).length,
    missingEvidenceCount: findings.filter((finding) => finding.evidenceMissing).length,
    citationSupportRate: 1,
    averageConfidence: 0.91,
    startedAt: "2026-06-17T10:02:00.000Z",
    completedAt: "2026-06-17T10:04:00.000Z",
    failedAt: null,
    createdAt: "2026-06-17T10:02:00.000Z",
    updatedAt: "2026-06-17T10:04:00.000Z",
    ...overrides,
    findings
  };
}

function buildChecklistRunSummary(run: ChecklistRunDetails): ChecklistRunSummary {
  return {
    id: run.id,
    documentId: run.documentId,
    templateId: run.templateId,
    templateKey: run.templateKey,
    templateName: run.templateName,
    templateVersion: run.templateVersion,
    status: run.status,
    failureReason: run.failureReason,
    totalQuestions: run.totalQuestions,
    completedQuestions: run.completedQuestions,
    verifiedFindingCount: run.verifiedFindingCount,
    missingEvidenceCount: run.missingEvidenceCount,
    citationSupportRate: run.citationSupportRate,
    averageConfidence: run.averageConfidence,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    failedAt: run.failedAt,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    findingCount: run.findings.length
  };
}

function buildChecklistFindingListResponse(run: ChecklistRunDetails): ChecklistFindingListResponse {
  return {
    documentId: run.documentId,
    runId: run.id,
    findings: run.findings.map((finding) => {
      const { citations, ...findingWithoutCitations } = finding;
      const primaryCitation = citations[0] ?? null;

      return {
        ...findingWithoutCitations,
        citationCount: citations.length,
        verifiedCitationCount: citations.filter((citation) => citation.verified).length,
        primaryCitation: primaryCitation
          ? {
              pageNumber: primaryCitation.pageNumber,
              section: primaryCitation.section,
              chunkPosition: primaryCitation.chunkPosition
            }
          : null
      };
    }),
    nextCursor: null,
    hasMore: false
  };
}

function buildChecklistFindingCitationsResponse(
  finding: ChecklistFindingDetails
): ChecklistFindingCitationsResponse {
  return {
    documentId: "doc_123",
    findingId: finding.id,
    citations: finding.citations
  };
}

function buildDocument(overrides: Partial<DocumentDetails> = {}): DocumentDetails {
  const status = overrides.status ?? "PROCESSING";
  const updatedAt = overrides.updatedAt ?? "2026-06-17T10:00:00.000Z";
  const chunkCount = overrides.chunkCount ?? 0;
  const indexingProgress = overrides.indexingProgress ?? {
    totalChunks: chunkCount,
    indexedChunks: status === "PENDING" || status === "PROCESSING" ? 0 : chunkCount
  };
  const processingStalled = status === "PROCESSING" && Date.now() - new Date(updatedAt).getTime() > 20 * 60 * 1000;
  const processingState = overrides.processingState ?? {
    currentStage: status === "EXTRACTED" ? "READY_FOR_CHECKLIST" : status === "FAILED" ? "TEXT_EXTRACTION" : "QUEUED",
    stageStatus: status === "EXTRACTED" ? "COMPLETED" : status === "FAILED" ? "FAILED" : "RUNNING",
    progress: {
      totalChunks: indexingProgress.totalChunks,
      indexedChunks: indexingProgress.indexedChunks,
      pageCount: overrides.pageCount ?? null,
      percent: indexingProgress.totalChunks > 0 ? Math.round((indexingProgress.indexedChunks / indexingProgress.totalChunks) * 100) : 0
    },
    retryable: processingStalled || status === "PENDING" || status === "FAILED",
    stalled: processingStalled,
    message: processingStalled
      ? "Queued for processing appears stalled. Retry processing."
      : status === "EXTRACTED"
        ? "Ready for checklist"
        : status === "FAILED"
          ? overrides.failureReason ?? "Text extraction failed. Retry processing."
          : "Queued for processing",
    stages: []
  } satisfies DocumentDetails["processingState"];

  return {
    id: "doc_123",
    fileName: "vendor-agreement.pdf",
    displayName: "Vendor agreement",
    description: null,
    project: null,
    mimeType: "application/pdf",
    sizeBytes: 2048,
    documentType: "UNKNOWN",
    status,
    processingRunId: null,
    uploadDate: "2026-06-17T10:00:00.000Z",
    updatedAt,
    rawText: null,
    pageCount: null,
    failureReason: null,
    extraction: null,
    artifacts: [],
    chunkCount,
    indexingProgress,
    processingState,
    recentMessages: [],
    checklistRun: null,
    ...overrides
  };
}

function buildDocumentWorkspaceStatus(document: DocumentDetails): DocumentWorkspaceStatus {
  return {
    id: document.id,
    fileName: document.fileName,
    displayName: document.displayName,
    description: document.description,
    project: document.project,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    documentType: document.documentType,
    status: document.status,
    processingRunId: document.processingRunId,
    uploadDate: document.uploadDate,
    updatedAt: document.updatedAt,
    contentLoaded: document.contentLoaded,
    workspaceLoaded: true,
    pageCount: document.pageCount,
    failureReason: document.failureReason,
    extraction: document.extraction,
    artifacts: document.artifacts,
    chunkCount: document.chunkCount,
    indexingProgress: document.indexingProgress,
    processingState: document.processingState
  };
}

function latestChecklistRunSummaryResponse(run: ChecklistRunDetails | null): LatestChecklistRunSummaryResponse {
  return {
    documentId: "doc_123",
    run: run ? buildChecklistRunSummary(run) : null
  };
}

function latestChecklistRunWorkspaceResponse(run: ChecklistRunDetails | null): LatestChecklistRunWorkspaceResponse {
  return {
    ...latestChecklistRunSummaryResponse(run),
    findings: run ? buildChecklistFindingListResponse(run) : null
  };
}

function buildQueueHealth(overrides: Partial<QueueHealthResponse> = {}): QueueHealthResponse {
  return {
    runtimeMode: "non-production",
    provider: "inngest",
    servePath: "/api/inngest",
    registeredFunctions: [
      {
        id: "process-document",
        trigger: {
          type: "event",
          name: "document/process.requested"
        }
      },
      {
        id: "continue-document-embedding-indexing",
        trigger: {
          type: "event",
          name: "document/embedding-indexing.continue"
        }
      }
    ],
    directLocalFallbackEnabled: true,
    fallbackBehaviors: [
      {
        operation: "document.retry",
        queueFailureBehavior: "local-direct"
      },
      {
        operation: "document.embedding-indexing",
        queueFailureBehavior: "fail"
      }
    ],
    recentFallback: null,
    status: "fallback-enabled",
    message: "Non-production retry fallback is enabled.",
    ...overrides
  };
}

function jsonResponse(body: unknown): Pick<Response, "json" | "ok"> {
  return {
    json: async () => body,
    ok: true
  };
}

function deferredResponse(): {
  promise: Promise<Pick<Response, "json" | "ok">>;
  resolve: (response: Pick<Response, "json" | "ok">) => void;
} {
  let resolveDeferred: (response: Pick<Response, "json" | "ok">) => void = () => undefined;
  const promise = new Promise<Pick<Response, "json" | "ok">>((resolve) => {
    resolveDeferred = resolve;
  });

  return {
    promise,
    resolve: resolveDeferred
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
  jest.setSystemTime(new Date("2026-06-17T10:05:00.000Z"));
  pushMock.mockReset();
  refreshMock.mockReset();
  fetchMock.mockReset();
  mockToastSuccess.mockReset();
  Object.defineProperty(global, "fetch", {
    configurable: true,
    value: fetchMock,
    writable: true
  });
  setDocumentVisibility("visible");
});

afterEach(() => {
  setDocumentVisibility("visible");
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

test("shows only the document title for implicit single-document workflow projects", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({
    displayName: "Standalone review packet",
    fileName: "standalone-review-packet.docx",
    status: "FAILED",
    project: {
      id: "implicit_project_123",
      name: "Single-document workflow: Standalone review packet",
      isImplicit: true
    }
  })} />);

  expect(screen.getByRole("heading", { name: "standalone-review-packet.docx" })).toBeVisible();
  expect(screen.queryByRole("link", { name: /Single-document workflow/i })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Document breadcrumb")).not.toBeInTheDocument();
});

test("shows the project breadcrumb for documents attached to a real project", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({
    displayName: "Credit agreement",
    fileName: "credit-agreement.docx",
    status: "FAILED",
    project: {
      id: "project_123",
      name: "Loan diligence",
      isImplicit: false
    }
  })} />);

  expect(screen.getByRole("link", { name: "Loan diligence" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "credit-agreement.docx" })).toBeVisible();
  expect(screen.getByLabelText("Document breadcrumb")).toBeVisible();
});

test("hydrates a lightweight workspace shell after navigation", async () => {
  jest.useRealTimers();
  const checklistRun = buildChecklistRun();
  const hydratedDocument = buildDocument({
    status: "EXTRACTED",
    contentLoaded: false,
    workspaceLoaded: true,
    chunkCount: 847,
    pageCount: 43,
    checklistRun: null
  });
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/documents/doc_123/processing-status") {
      return Promise.resolve(jsonResponse({ data: buildDocumentWorkspaceStatus(hydratedDocument) }));
    }

    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(checklistRun) }));
    }

    if (url === "/api/documents/doc_123/checklist-findings/finding_1/citations") {
      return Promise.resolve(jsonResponse({ data: buildChecklistFindingCitationsResponse(checklistRun.findings[0]) }));
    }

    return Promise.reject(new Error(`Unexpected fetch ${url}`));
  });

  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "EXTRACTED",
    contentLoaded: false,
    workspaceLoaded: false,
    chunkCount: 847,
    pageCount: 43,
    checklistRun: null
  })} />);

  expect(screen.getByText("Loading verified checklist findings and citations.")).toBeVisible();

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/processing-status", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-runs/latest/workspace?take=50", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });

  expect(await screen.findByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Persisted Cross-Default/ })).toBeVisible();
  expect(screen.queryByRole("complementary", { name: "Finding details" })).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain("/api/documents/doc_123/checklist-findings/finding_1/citations");
  fireEvent.click(screen.getByRole("button", { name: "Open Persisted Governing Law" }));
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-findings/finding_1/citations", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });
  jest.useFakeTimers();
});

test("loads checklist workspace without waiting for shell status hydration", async () => {
  jest.useRealTimers();
  const statusResponse = deferredResponse();
  const checklistRun = buildChecklistRun();
  const hydratedDocument = buildDocument({
    status: "EXTRACTED",
    contentLoaded: false,
    workspaceLoaded: true,
    chunkCount: 847,
    pageCount: 43,
    checklistRun: null
  });
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/documents/doc_123/processing-status") {
      return statusResponse.promise;
    }

    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(checklistRun) }));
    }

    return Promise.reject(new Error(`Unexpected fetch ${url}`));
  });

  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "EXTRACTED",
    contentLoaded: false,
    workspaceLoaded: false,
    chunkCount: 847,
    pageCount: 43,
    checklistRun: null
  })} />);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/processing-status", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-runs/latest/workspace?take=50", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });

  expect(await screen.findByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();

  statusResponse.resolve(jsonResponse({ data: buildDocumentWorkspaceStatus(hydratedDocument) }));
  await waitFor(() => {
    expect(screen.queryByText("Loading verified checklist findings and citations.")).not.toBeInTheDocument();
  });
  jest.useFakeTimers();
});

test("polls document details every 2.5 seconds while processing and stops after extraction", async () => {
  const extractedDocument = buildDocument({
        documentType: "CONTRACT",
        status: "EXTRACTED",
        contentLoaded: false,
        pageCount: 2,
      extraction: {
        type: "CONTRACT",
        fields: null,
        confidence: 0.93,
        updatedAt: "2026-06-17T10:02:00.000Z"
      },
      artifacts: [
        {
          id: "artifact_123",
          type: "SUMMARY",
          currentVersionId: "version_123"
        }
      ],
      chunkCount: 8,
      checklistRun: null
  });
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/documents/doc_123/processing-status") {
      return Promise.resolve(jsonResponse({ data: buildDocumentWorkspaceStatus(extractedDocument) }));
    }

    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(null) }));
    }

    return Promise.reject(new Error(`Unexpected fetch ${url}`));
  });

  render(<DocumentDetailClient initialDocument={buildDocument()} />);

  expect(fetchMock).not.toHaveBeenCalled();

  await act(async () => {
    jest.advanceTimersByTime(2500);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/processing-status", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });
  expect(await screen.findByLabelText("Status: Ready for checklist")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Verification Agent" })).toBeVisible();

  const fetchCountAfterExtraction = fetchMock.mock.calls.length;

  await act(async () => {
    jest.advanceTimersByTime(7500);
  });

  expect(fetchMock).toHaveBeenCalledTimes(fetchCountAfterExtraction);
});

test("backs off document status polling while processing state is unchanged", async () => {
  const processingDocument = buildDocument();
  fetchMock.mockResolvedValue(jsonResponse({ data: buildDocumentWorkspaceStatus(processingDocument) }));

  render(<DocumentDetailClient initialDocument={processingDocument} />);

  await act(async () => {
    jest.advanceTimersByTime(2500);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  await act(async () => {
    jest.advanceTimersByTime(4999);
  });

  expect(fetchMock).toHaveBeenCalledTimes(1);

  await act(async () => {
    jest.advanceTimersByTime(1);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

test("pauses document status polling while the tab is hidden and refreshes when visible", async () => {
  setDocumentVisibility("hidden");
  fetchMock.mockResolvedValue(jsonResponse({ data: buildDocumentWorkspaceStatus(buildDocument()) }));

  render(<DocumentDetailClient initialDocument={buildDocument()} />);

  await act(async () => {
    jest.advanceTimersByTime(30000);
  });

  expect(fetchMock).not.toHaveBeenCalled();

  setDocumentVisibility("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    jest.advanceTimersByTime(0);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/processing-status", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });
});

test("keeps rendered checklist rows mounted when extracted status polling repeats", async () => {
  const checklistRun = buildChecklistRun();
  const activeExtractedProcessingState = {
    currentStage: "READY_FOR_CHECKLIST",
    stageStatus: "RUNNING",
    progress: {
      totalChunks: 8,
      indexedChunks: 8,
      pageCount: 2,
      percent: 100
    },
    retryable: false,
    stalled: false,
    message: "Finalizing checklist readiness.",
    stages: []
  } satisfies DocumentDetails["processingState"];
  const polledDocument = buildDocument({
    status: "EXTRACTED",
    contentLoaded: false,
    pageCount: 2,
    chunkCount: 8,
    checklistRun: null,
    processingState: activeExtractedProcessingState
  });
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/documents/doc_123/processing-status") {
      return Promise.resolve(jsonResponse({ data: buildDocumentWorkspaceStatus(polledDocument) }));
    }

    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(checklistRun) }));
    }

    return Promise.reject(new Error(`Unexpected fetch ${url}`));
  });

  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "EXTRACTED",
    chunkCount: 8,
    checklistRun,
    processingState: activeExtractedProcessingState
  })} />);

  expect(screen.getByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();

  await act(async () => {
    jest.advanceTimersByTime(2500);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/processing-status", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(screen.getByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Persisted Cross-Default/ })).toBeVisible();
  expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain("/api/documents/doc_123/checklist-runs/latest/workspace?take=50");
});

test("polls a queued checklist run until persisted findings arrive", async () => {
  const completedRun = buildChecklistRun();
  const runningRun = buildChecklistRun({
    status: "RUNNING",
    findings: [],
    totalQuestions: 2,
    completedQuestions: 0,
    verifiedFindingCount: 0,
    missingEvidenceCount: 0,
    citationSupportRate: null,
    averageConfidence: null,
    completedAt: null,
    updatedAt: "2026-06-17T10:02:30.000Z"
  });
  let latestRun: ChecklistRunDetails | null = null;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(latestRun) }));
    }

    if (url === "/api/documents/doc_123/checklist-runs" && init?.method === "POST") {
      latestRun = runningRun;
      return Promise.resolve(jsonResponse({
        data: {
          documentId: "doc_123",
          queued: true,
          reused: false,
          run: runningRun
        }
      }));
    }

    if (url === "/api/documents/doc_123/checklist-findings/finding_1/citations") {
      return Promise.resolve(jsonResponse({ data: buildChecklistFindingCitationsResponse(completedRun.findings[0]) }));
    }

    return Promise.reject(new Error(`Unexpected fetch ${url}`));
  });

  render(<DocumentDetailClient initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 847, pageCount: 43 })} />);

  await waitFor(() => {
    expect(screen.getAllByRole("button", { name: "Run checklist" })[0]).toBeEnabled();
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Run checklist" })[0]);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-runs", {
      body: JSON.stringify({}),
      headers: {
        "Content-Type": "application/json"
      },
      method: "POST"
    });
  });
  expect(await screen.findByText("0/2 checks complete")).toBeVisible();
  latestRun = completedRun;

  await act(async () => {
    jest.advanceTimersByTime(2500);
  });

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-runs/latest/workspace?take=50", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });
  expect(await screen.findByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Persisted Cross-Default/ })).toBeVisible();
  expect(screen.queryByRole("complementary", { name: "Finding details" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Open Persisted Governing Law" }));
  expect(screen.getByRole("complementary", { name: "Finding details" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Persisted Governing Law" })).toBeVisible();
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-findings/finding_1/citations", expect.objectContaining({
      cache: "no-store",
      method: "GET"
    }));
  });

  const fetchCountAfterCompletion = fetchMock.mock.calls.length;

  await act(async () => {
    jest.advanceTimersByTime(7500);
  });

  expect(fetchMock).toHaveBeenCalledTimes(fetchCountAfterCompletion);
});

test("shows checklist startup progress while the run request is still pending", async () => {
  const pendingRunResponse = deferredResponse();
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(null) }));
    }

    if (url === "/api/documents/doc_123/checklist-runs" && init?.method === "POST") {
      return pendingRunResponse.promise;
    }

    return Promise.reject(new Error(`Unexpected fetch ${url}`));
  });

  render(<DocumentDetailClient initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 847, pageCount: 43 })} />);

  await waitFor(() => {
    expect(screen.getAllByRole("button", { name: "Run checklist" })[0]).toBeEnabled();
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Run checklist" })[0]);

  const progress = screen.getByRole("region", { name: "Checklist run progress" });
  expect(within(progress).getAllByText("Starting checklist run").length).toBeGreaterThan(0);
  expect(within(progress).getByText("Creating the run request and checking access to this document.")).toBeVisible();
  expect(screen.getByText("Checklist run is starting.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Running checklist" })).toBeDisabled();

  pendingRunResponse.resolve(jsonResponse({
    data: {
      documentId: "doc_123",
      queued: true,
      reused: false,
      run: buildChecklistRun({
        status: "RUNNING",
        findings: [],
        totalQuestions: 2,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null,
        completedAt: null,
        updatedAt: "2026-06-17T10:02:30.000Z"
      })
    }
  }));

  expect(await screen.findByText("0/2 checks complete")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Checklist run progress" })).not.toBeInTheDocument();
});

test("derives running checklist progress from persisted findings when run counters lag", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "EXTRACTED",
    chunkCount: 847,
    pageCount: 43,
    checklistRun: buildChecklistRun({
      status: "RUNNING",
      findings: [buildChecklistFinding()],
      totalQuestions: 2,
      completedQuestions: 0,
      verifiedFindingCount: 0,
      missingEvidenceCount: 0,
      citationSupportRate: null,
      averageConfidence: null,
      completedAt: null
    })
  })} />);

  expect(screen.getByText("1/2 checks complete")).toBeVisible();
  expect(screen.queryByText("0/2 checks complete")).not.toBeInTheDocument();
  expect(screen.getByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();
});

test("explains that checklist findings wait for extraction and indexing", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({ status: "PROCESSING", chunkCount: 0 })} />);

  expect(screen.getByRole("region", { name: "Processing status" })).toHaveTextContent("Queued for processing");
  expect(screen.queryByLabelText(/^Indexing progress:/)).not.toBeInTheDocument();
  expect(screen.getAllByText("Extraction and indexing are still running. Checklist findings unlock after indexed document chunks are ready.")).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "Run checklist" })).toHaveLength(1);
  for (const button of screen.getAllByRole("button", { name: "Run checklist" })) {
    expect(button).toBeDisabled();
  }
  expect(screen.getByRole("button", { name: "Processing" })).toBeDisabled();
});

test("reveals live chunk indexing progress while processing", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "PROCESSING",
    chunkCount: 129,
    indexingProgress: {
      totalChunks: 129,
      indexedChunks: 80
    }
  })} />);

  expect(screen.getByLabelText("Indexing progress: 80 / 129 chunks indexed")).toBeInTheDocument();
  expect(screen.getAllByText("80 / 129 chunks indexed")).toHaveLength(1);
  expect(screen.getByText("62%")).toBeVisible();
  expect(screen.getByRole("button", { name: "Processing" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Run checklist" })).toBeDisabled();
});

test("does not clutter the workspace with passive queue fallback mode", () => {
  render(<DocumentDetailClient
    initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 8, checklistRun: buildChecklistRun() })}
    initialQueueHealth={buildQueueHealth()}
  />);

  expect(screen.queryByRole("region", { name: "Queue status" })).not.toBeInTheDocument();
});

test("surfaces observed local fallback with clear operator copy", () => {
  render(<DocumentDetailClient
    initialDocument={buildDocument({ status: "PROCESSING", chunkCount: 0 })}
    initialQueueHealth={buildQueueHealth({
      recentFallback: {
        route: "document.retry",
        status: "running",
        reason: "inngest-send-failed",
        startedAt: "2026-06-17T10:04:00.000Z",
        completedAt: null
      },
      status: "fallback-observed",
      message: "A local direct processing fallback is running."
    })}
  />);

  expect(screen.queryByLabelText(/Queue status:/)).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Queue status" })).toHaveTextContent("Processing locally outside Inngest. The Inngest UI may show 0 events for this work.");
});

test("stops polling and allows retry when processing is stale", async () => {
  fetchMock.mockResolvedValue(jsonResponse({
    data: {
      documentId: "doc_123",
      queued: true,
      queueMode: "inngest"
    }
  }));

  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "PROCESSING",
    updatedAt: "2026-06-17T09:40:00.000Z",
    chunkCount: 0,
    processingState: {
      currentStage: "EMBEDDING_INDEXING",
      stageStatus: "RUNNING",
      progress: {
        totalChunks: 129,
        indexedChunks: 82,
        pageCount: null,
        percent: 64
      },
      retryable: true,
      stalled: true,
      message: "Indexing document appears stalled. Retry processing.",
      stages: []
    }
  })} />);

  expect(screen.getAllByText("Indexing document appears stalled. Retry processing.").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Re-run processing" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Retry processing" })).toBeEnabled();

  await act(async () => {
    jest.advanceTimersByTime(7500);
  });

  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Retry processing" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/extract/doc_123", {
      method: "POST"
    });
  });
  expect(mockToastSuccess).toHaveBeenCalledWith("Processing queued.");
});

test("does not poll when the initial document status is terminal", async () => {
  render(<DocumentDetailClient initialDocument={buildDocument({ status: "FAILED", failureReason: "OCR failed." })} />);

  await act(async () => {
    jest.advanceTimersByTime(7500);
  });

  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getAllByText("OCR failed.").length).toBeGreaterThan(0);
});

test("renders only the verification review workspace for a document", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 847, pageCount: 43, checklistRun: buildChecklistRun() })} />);

  expect(screen.getByRole("heading", { name: "vendor-agreement.pdf" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Verification Agent" })).toBeVisible();
  expect(screen.getByRole("button", { name: "All 2" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Found 1" })).toBeVisible();
  expect(screen.getByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();
  expect(screen.getByRole("row", { name: /Persisted Cross-Default/ })).toBeVisible();
  expect(screen.queryByRole("complementary", { name: "Finding details" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Open Persisted Governing Law" }));
  expect(screen.getByRole("complementary", { name: "Finding details" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Persisted Governing Law" })).toBeVisible();
  expect(screen.queryByRole("row", { name: /Prepayment Penalty/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/Meridian/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Atlas/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Acme Diligence/i)).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Overview" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Reports" })).not.toBeInTheDocument();
});

test("marks failed checklist progress explicitly", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "EXTRACTED",
    chunkCount: 847,
    pageCount: 43,
    checklistRun: buildChecklistRun({
      status: "FAILED",
      findings: [buildChecklistFinding()],
      completedQuestions: 1,
      totalQuestions: 2,
      failureReason: "Checklist run failed. Please retry.",
      failedAt: "2026-06-17T10:04:00.000Z"
    })
  })} />);

  expect(screen.getByText("1/2 checks complete, failed")).toBeVisible();
  expect(screen.getByText(/Checklist run failed\. Please retry\./)).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry checklist" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Run checklist" })).not.toBeInTheDocument();
});

test("surfaces checklist item execution failures separately from review status", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({
    status: "EXTRACTED",
    chunkCount: 847,
    pageCount: 43,
    checklistRun: buildChecklistRun({
      findings: [
        buildChecklistFinding({
          status: "NEEDS_REVIEW",
          executionStatus: "FAILED",
          riskLevel: "UNKNOWN",
          answer: "Checklist evaluation failed before a validated, reviewer-verifiable finding could be produced.",
          rationale: "The model response for this checklist question could not be validated.",
          confidence: null,
          citationQuoteVerified: false,
          evidenceMissing: true,
          qualityIssues: ["CHECKLIST_ITEM_FAILED"],
          citations: []
        })
      ]
    })
  })} />);

  expect(screen.getByRole("row", { name: /Execution failed/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Open Persisted Governing Law" }));
  expect(screen.getByText("Execution failed. Retry the checklist or review this item manually.")).toBeVisible();
  expect(screen.getByText(/failed before a validated result could be produced/)).toBeVisible();
});

test("filters found checklist items", () => {
  render(<DocumentDetailClient initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 847, pageCount: 43, checklistRun: buildChecklistRun() })} />);

  fireEvent.click(screen.getByRole("button", { name: "Found 1" }));

  expect(screen.getByRole("button", { name: "Found 1" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("row", { name: /Persisted Governing Law/ })).toBeVisible();
  expect(screen.queryByRole("row", { name: /Persisted Cross-Default/ })).not.toBeInTheDocument();
});

test("opens persisted evidence details and records a reviewer decision", async () => {
  const updatedFinding = buildChecklistFinding({
    id: "finding_2",
    questionId: "question_2",
    questionKey: "cross_default",
    questionLabel: "Persisted Cross-Default",
    questionPrompt: "Identify cross-default terms.",
    questionPosition: 2,
    status: "AT_RISK",
    riskLevel: "HIGH",
    answer: "Cross-default is triggered above $500,000.",
    rationale: "The threshold is low for the facility size.",
    confidence: 0.88,
    reviewerStatus: "REJECTED",
    reviewerNote: "Threshold not acceptable.",
    reviewedBy: "user_123",
    reviewedAt: "2026-06-17T10:05:00.000Z",
    citations: [
      {
        id: "finding_citation_2",
        chunkId: "chunk_2",
        citationIndex: 1,
        quotedText: "Indebtedness in excess of $500,000",
        pageNumber: 12,
        section: "Events of Default",
        chunkPosition: 36,
        relevanceScore: 0.89,
        verified: true
      }
    ]
  });
  fetchMock.mockResolvedValue(jsonResponse({
    data: {
      documentId: "doc_123",
      finding: updatedFinding
    }
  }));
  render(<DocumentDetailClient initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 847, pageCount: 43, checklistRun: buildChecklistRun() })} />);

  fireEvent.click(screen.getByRole("button", { name: "Open Persisted Cross-Default" }));

  const drawer = screen.getByRole("complementary", { name: "Finding details" });
  expect(within(drawer).getByRole("heading", { name: "Persisted Cross-Default" })).toBeVisible();
  expect(within(drawer).getByText(/Cross-default is triggered above \$500,000/)).toBeVisible();
  expect(within(drawer).getByText(/Indebtedness in excess of \$500,000/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Reject" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/checklist-findings/finding_2/review", expect.objectContaining({
      body: JSON.stringify({
        reviewerStatus: "REJECTED",
        reviewerNote: null
      }),
      method: "PATCH"
    }));
  });
  await waitFor(() => {
    expect(within(drawer).getByRole("button", { name: "Reject" })).toHaveClass("bg-[#3a171d]");
  });
});

test("allows retrying processing for a failed document", async () => {
  fetchMock.mockResolvedValue(jsonResponse({
    data: {
      documentId: "doc_123",
      queued: true,
      queueMode: "inngest"
    }
  }));

  render(<DocumentDetailClient initialDocument={buildDocument({ status: "FAILED", failureReason: "Queue unavailable." })} />);

  fireEvent.click(screen.getByRole("button", { name: "Retry processing" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/extract/doc_123", {
      method: "POST"
    });
  });
  expect(mockToastSuccess).toHaveBeenCalledWith("Processing queued.");
  expect(refreshMock).toHaveBeenCalled();
  await waitFor(() => {
    expect(screen.queryByText("Queue unavailable.")).not.toBeInTheDocument();
  });
  expect(await screen.findByLabelText("Status: Queued for processing")).toBeInTheDocument();
});

test("accepts explicit local processing fallback without pretending the job was queued", async () => {
  fetchMock.mockResolvedValue(jsonResponse({
    data: {
      documentId: "doc_123",
      queued: false,
      queueMode: "local-direct"
    }
  }));

  render(<DocumentDetailClient initialDocument={buildDocument({ status: "FAILED", failureReason: "Queue unavailable." })} />);

  fireEvent.click(screen.getByRole("button", { name: "Retry processing" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/extract/doc_123", {
      method: "POST"
    });
  });
  expect(mockToastSuccess).toHaveBeenCalledWith("Processing completed locally.");
  expect(refreshMock).toHaveBeenCalled();
  await waitFor(() => {
    expect(screen.getByRole("region", { name: "Queue status" })).toHaveTextContent("Ran locally outside Inngest. The Inngest UI may show 0 events for this retry.");
  });
  expect(screen.queryByLabelText("Status: Pending")).not.toBeInTheDocument();
});

test("submits a grounded chat question and renders the cited answer for assistive review", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/documents/doc_123/checklist-runs/latest/workspace?take=50") {
      return Promise.resolve(jsonResponse({ data: latestChecklistRunWorkspaceResponse(null) }));
    }

    return Promise.resolve(jsonResponse({
      data: {
        documentId: "doc_123",
        conversationId: "conversation_123",
        userMessage: {
          id: "message_user_123",
          role: "user",
          content: "What is the renewal term?",
          createdAt: "2026-06-17T10:03:00.000Z",
          citations: []
        },
        assistantMessage: {
          id: "message_assistant_123",
          role: "assistant",
          content: "The agreement renews annually unless either party gives notice.",
          createdAt: "2026-06-17T10:03:01.000Z",
          citations: [
            {
              id: "citation_123",
              chunkId: "chunk_123",
              citationIndex: 1,
              quotedText: "The term renews for successive one-year periods.",
              pageNumber: 4,
              section: "Renewal",
              chunkPosition: 7,
              relevanceScore: 0.91
            }
          ]
        }
      }
    }));
  });

  render(<DocumentDetailClient initialDocument={buildDocument({ status: "EXTRACTED", chunkCount: 8 })} />);

  fireEvent.change(screen.getByLabelText("Ask a question about this document"), {
    target: {
      value: "What is the renewal term?"
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Send question" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/doc_123/questions", expect.objectContaining({
      body: JSON.stringify({
        question: "What is the renewal term?"
      }),
      method: "POST"
    }));
  });
  expect(await screen.findByText("The agreement renews annually unless either party gives notice.")).toBeInTheDocument();
  expect(screen.getByText(/The term renews for successive one-year periods/)).toBeInTheDocument();
  expect(screen.getByText(/Page 4 · Renewal/)).toBeInTheDocument();
});
