import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ProjectMatrixView } from "@/components/project-matrix-view";
import type { ProjectChecklistRunDetails, ProjectMatrixCellDetails, ProjectMatrixData } from "@/types/api";

const fetchMock = jest.fn();
type ProjectMatrixDocumentRow = ProjectMatrixData["rows"][number];

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body
  } as Response;
}

function buildProjectRun(): ProjectChecklistRunDetails {
  return {
    id: "project_run_123",
    projectId: "project_123",
    templateId: "template_123",
    templateKey: "contract_review_standard",
    templateName: "Contract Review - Standard",
    templateVersion: 1,
    status: "COMPLETED",
    runState: "complete",
    failureReason: null,
    totalDocuments: 1,
    completedDocuments: 1,
    failedDocuments: 0,
    totalQuestions: 1,
    completedQuestions: 1,
    verifiedFindingCount: 1,
    missingEvidenceCount: 0,
    citationSupportRate: 1,
    averageConfidence: 0.94,
    startedAt: "2026-06-29T12:00:00.000Z",
    completedAt: "2026-06-29T12:03:00.000Z",
    failedAt: null,
    createdAt: "2026-06-29T12:00:00.000Z",
    updatedAt: "2026-06-29T12:03:00.000Z",
    documents: [
      {
        id: "project_run_document_123",
        projectRunId: "project_run_123",
        projectId: "project_123",
        documentId: "doc_123",
        fileName: "agreement.pdf",
        displayName: "Agreement.pdf",
        projectDocumentId: "membership_123",
        documentRunId: "run_123",
        status: "COMPLETED",
        runState: "complete",
        failureReason: null,
        totalQuestions: 1,
        completedQuestions: 1,
        verifiedFindingCount: 1,
        missingEvidenceCount: 0,
        citationSupportRate: 1,
        averageConfidence: 0.94,
        startedAt: "2026-06-29T12:00:00.000Z",
        completedAt: "2026-06-29T12:03:00.000Z",
        failedAt: null,
        createdAt: "2026-06-29T12:00:00.000Z",
        updatedAt: "2026-06-29T12:03:00.000Z"
      }
    ]
  };
}

function buildCell(overrides: Partial<ProjectMatrixCellDetails> = {}): ProjectMatrixCellDetails {
  return {
    id: "project_cell_123",
    projectRunId: "project_run_123",
    projectRunDocumentId: "project_run_document_123",
    projectId: "project_123",
    projectDocumentId: "membership_123",
    documentId: "doc_123",
    sourceFindingId: "finding_123",
    questionId: "question_123",
    questionKey: "governing_law",
    questionLabel: "Governing Law",
    questionPrompt: "Identify governing law.",
    questionPosition: 1,
    status: "FOUND",
    executionStatus: "COMPLETED",
    riskLevel: "NONE",
    answer: "New York law applies.",
    rationale: "The clause names New York.",
    confidence: 0.94,
    citationQuoteVerified: true,
    evidenceMissing: false,
    qualityIssues: [],
    reviewerStatus: "PENDING",
    reviewerNote: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: "2026-06-29T12:02:00.000Z",
    updatedAt: "2026-06-29T12:02:00.000Z",
    evidenceCount: 1,
    verifiedEvidenceCount: 1,
    evidence: [
      {
        id: "project_cell_evidence_1",
        cellId: "project_cell_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        projectId: "project_123",
        projectDocumentId: "membership_123",
        documentId: "doc_123",
        chunkId: "chunk_123",
        citationIndex: 1,
        quotedText: "This Agreement shall be governed by New York law.",
        pageNumber: 4,
        section: "Governing Law",
        chunkPosition: 12,
        chunkContentHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        relevanceScore: 0.91,
        verified: true,
        createdAt: "2026-06-29T12:02:00.000Z"
      }
    ],
    ...overrides
  };
}

function buildRow(overrides: Partial<ProjectMatrixDocumentRow> = {}): ProjectMatrixDocumentRow {
  return {
    projectRunDocumentId: "project_run_document_123",
    projectDocumentId: "membership_123",
    documentId: "doc_123",
    documentFileName: "contract.pdf",
    documentDisplayName: "Contract.pdf",
    documentType: "CONTRACT",
    documentRunId: "run_123",
    status: "COMPLETED",
    runState: "complete",
    failureReason: null,
    plannedCellCount: 1,
    generatedCellCount: 1,
    missingCellCount: 0,
    cells: [buildCell()],
    ...overrides
  };
}

function buildMatrix(cell: ProjectMatrixCellDetails = buildCell()): ProjectMatrixData {
  return {
    projectId: "project_123",
    run: buildProjectRun(),
    runState: "complete",
    questions: [
      {
        id: "question_123",
        key: "governing_law",
        label: "Governing Law",
        prompt: "Identify governing law.",
        position: 1
      }
    ],
    rows: [buildRow({ cells: [cell] })],
    plannedCellCount: 1,
    generatedCellCount: 1,
    missingCellCount: 0
  };
}

function buildTwoQuestionMatrix(rows: ProjectMatrixDocumentRow[]): ProjectMatrixData {
  return {
    projectId: "project_123",
    run: buildProjectRun(),
    runState: "complete",
    questions: [
      {
        id: "question_123",
        key: "governing_law",
        label: "Governing Law",
        prompt: "Identify governing law.",
        position: 1
      },
      {
        id: "question_456",
        key: "assignment",
        label: "Assignment",
        prompt: "Identify assignment restrictions.",
        position: 2
      }
    ],
    rows,
    plannedCellCount: rows.reduce((sum, row) => sum + row.plannedCellCount, 0),
    generatedCellCount: rows.reduce((sum, row) => sum + row.generatedCellCount, 0),
    missingCellCount: rows.reduce((sum, row) => sum + row.missingCellCount, 0)
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-06-29T12:12:00.000Z"));
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({
    data: {
      projectId: "project_123",
      matrix: buildMatrix()
    }
  }));
  global.fetch = fetchMock;
});

afterEach(() => {
  jest.useRealTimers();
});

test("shows an empty project matrix state", () => {
  const matrix = buildMatrix();
  matrix.run = null;
  matrix.runState = "pending";
  matrix.rows = [];
  matrix.plannedCellCount = 0;
  matrix.generatedCellCount = 0;
  matrix.missingCellCount = 0;

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={matrix} />);

  expect(screen.getByText("No project documents in this matrix.")).toBeInTheDocument();
  expect(screen.getByText("Add project documents to populate the matrix.")).toBeInTheDocument();
  expect(screen.getByText("0 of 0 cells generated")).toBeInTheDocument();
});

test("refreshes a stale empty project matrix without a page reload", async () => {
  const staleMatrix = buildMatrix();
  staleMatrix.run = null;
  staleMatrix.runState = "pending";
  staleMatrix.rows = [];
  staleMatrix.plannedCellCount = 0;
  staleMatrix.generatedCellCount = 0;
  staleMatrix.missingCellCount = 0;

  fetchMock.mockResolvedValueOnce(jsonResponse({
    data: {
      projectId: "project_123",
      matrix: buildMatrix()
    }
  }));

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={staleMatrix} />);

  expect(screen.getByText("No project documents in this matrix.")).toBeInTheDocument();
  await waitFor(() => {
    expect(within(screen.getByRole("table")).getByText("Contract.pdf")).toBeInTheDocument();
  });
  expect(screen.getByText("1 of 1 cells generated")).toBeInTheDocument();
});

test("shows uploaded but unprocessed project documents as empty pending cells", () => {
  const matrix = buildTwoQuestionMatrix([
    buildRow({
      projectRunDocumentId: null,
      projectDocumentId: "membership_a",
      documentId: "doc_a",
      documentFileName: "contract-a.pdf",
      documentDisplayName: "Contract A.pdf",
      documentRunId: null,
      status: null,
      runState: "pending",
      plannedCellCount: 2,
      generatedCellCount: 0,
      missingCellCount: 2,
      cells: []
    })
  ]);
  matrix.run = null;
  matrix.runState = "pending";

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={matrix} />);

  const table = screen.getByRole("table");
  expect(within(table).getByText("Contract A.pdf")).toBeInTheDocument();
  expect(screen.getByText("0 of 2 cells generated - 2 pending")).toBeInTheDocument();
  expect(within(table).getAllByText("Empty")).toHaveLength(2);
  expect(within(table).getAllByText("Run a project checklist to generate this cell.")).toHaveLength(2);
});

test("shows real project matrix review state and records a needs-review decision", async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        matrix: buildMatrix()
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        cellId: "project_cell_123",
        trace: []
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        cellId: "project_cell_123",
        evidenceCount: 1,
        verifiedEvidenceCount: 1,
        evidence: buildCell().evidence
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        cell: buildCell({
          reviewerStatus: "NEEDS_REVIEW",
          reviewerNote: null,
          reviewedBy: "user_123",
          reviewedAt: "2026-06-29T12:10:00.000Z",
          updatedAt: "2026-06-29T12:10:00.000Z"
        })
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        cellId: "project_cell_123",
        trace: [
          {
            id: "trace_review_123",
            userId: "user_123",
            projectId: "project_123",
            projectRunId: "project_run_123",
            projectRunDocumentId: "project_run_document_123",
            projectDocumentId: "membership_123",
            documentId: "doc_123",
            documentRunId: "run_123",
            sourceFindingId: "finding_123",
            projectMatrixCellId: "project_cell_123",
            questionId: "question_123",
            eventType: "REVIEWER_DECISION",
            status: "COMPLETED",
            sequence: 60,
            title: "Reviewer marked needs review",
            summary: "The matrix cell was marked for project review.",
            metadata: {
              reviewerStatus: "NEEDS_REVIEW"
            },
            occurredAt: "2026-06-29T12:10:00.000Z",
            createdAt: "2026-06-29T12:10:00.000Z"
          }
        ]
      }
  }));

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={buildMatrix()} />);
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/matrix", {
      cache: "no-store",
      method: "GET"
    });
  });

  expect(screen.queryByText("JO")).not.toBeInTheDocument();
  expect(screen.queryByText("2m ago")).not.toBeInTheDocument();
  expect(screen.getByText("0 approved, 1 need review")).toBeInTheDocument();
  expect(within(screen.getByRole("table")).getByText(/Pending review$/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Open evidence and trace for Governing Law in Contract.pdf" }));
  const panel = screen.getByRole("complementary", { name: "Finding evidence and trace panel" });
  expect(within(panel).getByText("Pending review")).toBeInTheDocument();
  await waitFor(() => {
    expect(within(panel).getByText("This Agreement shall be governed by New York law.")).toBeInTheDocument();
  });

  fireEvent.click(within(panel).getByRole("button", { name: "Mark needs review" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenNthCalledWith(4, "/api/projects/project_123/matrix/cells/project_cell_123/review", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        reviewerStatus: "NEEDS_REVIEW"
      })
    });
  });
  expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/projects/project_123/matrix", {
    cache: "no-store",
    method: "GET"
  });
  expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/projects/project_123/matrix/cells/project_cell_123/trace");
  expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/projects/project_123/matrix/cells/project_cell_123/evidence");
  await waitFor(() => {
    expect(fetchMock).toHaveBeenNthCalledWith(5, "/api/projects/project_123/matrix/cells/project_cell_123/trace");
  });
  await waitFor(() => {
    expect(within(panel).getByText("Reviewed 2m ago")).toBeInTheDocument();
  });
  expect(within(panel).getByText("Reviewer marked needs review")).toBeInTheDocument();
  expect(within(panel).getAllByText("Needs review").length).toBeGreaterThan(0);
  expect(screen.getByText("Updated 2m ago")).toBeInTheDocument();
});

test("shows mixed pending, complete, and failed cells and filters by status, document, and reviewer state", () => {
  const approvedGoverningLaw = buildCell({
    id: "cell_a_1",
    documentId: "doc_a",
    projectDocumentId: "membership_a",
    projectRunDocumentId: "project_run_document_a",
    reviewerStatus: "APPROVED",
    reviewedAt: "2026-06-29T12:06:00.000Z",
    answer: "New York law applies."
  });
  const approvedAssignment = buildCell({
    id: "cell_a_2",
    documentId: "doc_a",
    projectDocumentId: "membership_a",
    projectRunDocumentId: "project_run_document_a",
    questionId: "question_456",
    questionKey: "assignment",
    questionLabel: "Assignment",
    questionPrompt: "Identify assignment restrictions.",
    questionPosition: 2,
    reviewerStatus: "APPROVED",
    reviewedAt: "2026-06-29T12:06:00.000Z",
    answer: "Assignment requires prior written consent."
  });
  const rejectedRisk = buildCell({
    id: "cell_b_1",
    documentId: "doc_b",
    projectDocumentId: "membership_b",
    projectRunDocumentId: "project_run_document_b",
    status: "AT_RISK",
    riskLevel: "HIGH",
    reviewerStatus: "REJECTED",
    answer: "The governing law clause conflicts with venue language."
  });
  const pendingMissing = buildCell({
    id: "cell_b_2",
    documentId: "doc_b",
    projectDocumentId: "membership_b",
    projectRunDocumentId: "project_run_document_b",
    questionId: "question_456",
    questionKey: "assignment",
    questionLabel: "Assignment",
    questionPrompt: "Identify assignment restrictions.",
    questionPosition: 2,
    status: "NOT_FOUND",
    reviewerStatus: "PENDING",
    answer: "No assignment restriction was found."
  });
  const pendingComplete = buildCell({
    id: "cell_c_1",
    documentId: "doc_c",
    projectDocumentId: "membership_c",
    projectRunDocumentId: "project_run_document_c",
    reviewerStatus: "PENDING",
    answer: "Delaware law applies."
  });
  const failedCell = buildCell({
    id: "cell_c_2",
    documentId: "doc_c",
    projectDocumentId: "membership_c",
    projectRunDocumentId: "project_run_document_c",
    questionId: "question_456",
    questionKey: "assignment",
    questionLabel: "Assignment",
    questionPrompt: "Identify assignment restrictions.",
    questionPosition: 2,
    executionStatus: "FAILED",
    status: "NEEDS_REVIEW",
    riskLevel: "UNKNOWN",
    reviewerStatus: "PENDING",
    answer: "Checklist evaluation failed before a reviewer-verifiable finding could be produced.",
    confidence: null,
    citationQuoteVerified: false,
    evidenceMissing: true,
    evidenceCount: 0,
    verifiedEvidenceCount: 0,
    evidence: []
  });
  const matrix = buildTwoQuestionMatrix([
    buildRow({
      projectRunDocumentId: "project_run_document_a",
      projectDocumentId: "membership_a",
      documentId: "doc_a",
      documentFileName: "contract-a.pdf",
      documentDisplayName: "Contract A.pdf",
      plannedCellCount: 2,
      generatedCellCount: 2,
      cells: [approvedGoverningLaw, approvedAssignment]
    }),
    buildRow({
      projectRunDocumentId: "project_run_document_b",
      projectDocumentId: "membership_b",
      documentId: "doc_b",
      documentFileName: "contract-b.pdf",
      documentDisplayName: "Contract B.pdf",
      plannedCellCount: 2,
      generatedCellCount: 2,
      cells: [rejectedRisk, pendingMissing]
    }),
    buildRow({
      projectRunDocumentId: "project_run_document_c",
      projectDocumentId: "membership_c",
      documentId: "doc_c",
      documentFileName: "contract-c.pdf",
      documentDisplayName: "Contract C.pdf",
      plannedCellCount: 2,
      generatedCellCount: 2,
      cells: [pendingComplete, failedCell]
    })
  ]);

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={matrix} />);

  const table = screen.getByRole("table");
  expect(within(table).getByText("Contract A.pdf")).toBeInTheDocument();
  expect(within(table).getByText("Contract B.pdf")).toBeInTheDocument();
  expect(within(table).getByText("Contract C.pdf")).toBeInTheDocument();
  expect(within(table).getByText("2 of 2 cells approved")).toBeInTheDocument();
  expect(within(table).getByText("Failed")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /^At risk/ }));
  expect(within(table).queryByText("Contract A.pdf")).not.toBeInTheDocument();
  expect(within(table).getByText("Contract B.pdf")).toBeInTheDocument();
  expect(within(table).queryByText("Contract C.pdf")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /^All/ }));
  fireEvent.change(screen.getByLabelText("Filter matrix by document"), {
    target: {
      value: "doc_c"
    }
  });
  expect(within(table).queryByText("Contract A.pdf")).not.toBeInTheDocument();
  expect(within(table).queryByText("Contract B.pdf")).not.toBeInTheDocument();
  expect(within(table).getByText("Contract C.pdf")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Filter matrix by document"), {
    target: {
      value: "all"
    }
  });
  fireEvent.change(screen.getByLabelText("Filter matrix by reviewer state"), {
    target: {
      value: "REJECTED"
    }
  });
  expect(within(table).queryByText("Contract A.pdf")).not.toBeInTheDocument();
  expect(within(table).getByText("Contract B.pdf")).toBeInTheDocument();
  expect(within(table).queryByText("Contract C.pdf")).not.toBeInTheDocument();
});

test("loads complete evidence records for the selected matrix cell", async () => {
  const firstEvidence = buildCell().evidence[0];
  if (!firstEvidence) {
    throw new Error("Expected test cell evidence fixture.");
  }

  const completeEvidence = [
    firstEvidence,
    {
      ...firstEvidence,
      id: "project_cell_evidence_2",
      citationIndex: 2,
      chunkId: "chunk_456",
      quotedText: "Either party may terminate this Agreement on thirty days notice.",
      pageNumber: 8,
      chunkPosition: 123
    },
    {
      ...firstEvidence,
      id: "project_cell_evidence_3",
      citationIndex: 3,
      chunkId: "chunk_789",
      quotedText: "Termination rights survive the renewal term.",
      pageNumber: 9,
      chunkPosition: 124
    }
  ];
  const previewCell = buildCell({
    evidenceCount: 3,
    verifiedEvidenceCount: 3,
    evidence: completeEvidence.slice(0, 2)
  });

  fetchMock
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        matrix: buildMatrix(previewCell)
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        cellId: "project_cell_123",
        trace: []
      }
    }))
    .mockResolvedValueOnce(jsonResponse({
      data: {
        projectId: "project_123",
        cellId: "project_cell_123",
        evidenceCount: 3,
        verifiedEvidenceCount: 3,
        evidence: completeEvidence
      }
  }));

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={buildMatrix(previewCell)} />);
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project_123/matrix", {
      cache: "no-store",
      method: "GET"
    });
  });

  fireEvent.click(screen.getByRole("button", { name: "Open evidence and trace for Governing Law in Contract.pdf" }));
  const panel = screen.getByRole("complementary", { name: "Finding evidence and trace panel" });

  expect(within(panel).getByText("Loading complete evidence records...")).toBeInTheDocument();
  await waitFor(() => {
    expect(within(panel).getByText("Termination rights survive the renewal term.")).toBeInTheDocument();
  });
  expect(within(panel).getByText("3/3 verified")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/projects/project_123/matrix/cells/project_cell_123/evidence");
});

test("shows partial matrix plan coverage when planned cells are missing", () => {
  const matrix = buildMatrix();
  matrix.runState = "partial";
  matrix.plannedCellCount = 2;
  matrix.generatedCellCount = 1;
  matrix.missingCellCount = 1;
  matrix.run = {
    ...buildProjectRun(),
    status: "FAILED",
    runState: "partial",
    failedDocuments: 1,
    failureReason: "1 project checklist member document failed.",
    failedAt: "2026-06-29T12:05:00.000Z"
  };
  matrix.questions = [
    ...matrix.questions,
    {
      id: "question_456",
      key: "assignment",
      label: "Assignment",
      prompt: "Identify assignment restrictions.",
      position: 2
    }
  ];
  matrix.rows = matrix.rows.map((row) => ({
    ...row,
    runState: "partial",
    plannedCellCount: 2,
    generatedCellCount: 1,
    missingCellCount: 1
  }));

  render(<ProjectMatrixView projectId="project_123" projectName="Project Alpha" initialMatrixData={matrix} />);

  expect(screen.getByText(/1 of 2 cells generated/)).toBeInTheDocument();
  expect(screen.getByText(/1 pending/)).toBeInTheDocument();
  expect(screen.getByText("0 approved, 2 need review")).toBeInTheDocument();
});
