import Anthropic from "@anthropic-ai/sdk";
import { AppError } from "@/lib/api-error";
import { getEnv } from "@/lib/env";
import { getPrisma } from "@/lib/server/prisma";
import { recordAuditEvent } from "@/lib/services/audit-service";
import { ModelProviderBackpressureError } from "@/lib/services/model-call-service";
import {
  CHECKLIST_QUESTION_CONCURRENCY,
  PROJECT_CHECKLIST_DOCUMENT_CONCURRENCY,
  PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS,
  failUnqueuedChecklistRun,
  failUnqueuedProjectChecklistRun,
  getProjectMatrixData,
  getProjectMatrixCellEvidence,
  getProjectMatrixCellTrace,
  listProjectChecklistRunsForProject,
  mapWithBoundedConcurrency,
  recoverProjectChecklistRunDocuments,
  runDocumentChecklist,
  runProjectChecklist,
  runProjectChecklistDocument,
  startDocumentChecklistRun,
  startProjectChecklistRun,
  updateChecklistFindingReview,
  updateProjectMatrixCellReview
} from "@/lib/services/checklist-service";
import { getOwnedDocument } from "@/lib/services/document-service";
import { findRelevantDocumentChunks, findRelevantDocumentChunksForQueries, getDocumentEmbeddingIndexingProgress } from "@/lib/services/rag-service";
import type { Document } from "@prisma/client";
import { parseChecklistFixture } from "../../evals/checklist-eval";
import phase1ContractChecklistFixture from "../../evals/fixtures/phase1-contract-checklist.json";

const mockMessagesCreate = jest.fn();

jest.mock("@anthropic-ai/sdk", () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    messages: {
      create: mockMessagesCreate
    }
  }))
}));

jest.mock("@/lib/env", () => ({
  getEnv: jest.fn(),
  getModelProviderIdForOperation: jest.fn(() => "anthropic"),
  requireModelProviderConfig: jest.fn(() => ({
    provider: "anthropic",
    apiKey: "anthropic-key",
    model: "claude-sonnet-4-6",
    maxUsdPerCall: undefined
  }))
}));

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn(),
  logServerInfo: jest.fn()
}));

jest.mock("@/lib/services/audit-service", () => ({
  recordAuditEvent: jest.fn()
}));

jest.mock("@/lib/services/document-service", () => ({
  getOwnedDocument: jest.fn()
}));

jest.mock("@/lib/services/rag-service", () => ({
  findRelevantDocumentChunks: jest.fn(),
  findRelevantDocumentChunksForQueries: jest.fn(),
  getDocumentEmbeddingIndexingProgress: jest.fn()
}));

const getEnvMock = getEnv as jest.MockedFunction<typeof getEnv>;
const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const recordAuditEventMock = recordAuditEvent as jest.MockedFunction<typeof recordAuditEvent>;
const getOwnedDocumentMock = getOwnedDocument as jest.MockedFunction<typeof getOwnedDocument>;
const findRelevantDocumentChunksMock = findRelevantDocumentChunks as jest.MockedFunction<typeof findRelevantDocumentChunks>;
const findRelevantDocumentChunksForQueriesMock = findRelevantDocumentChunksForQueries as jest.MockedFunction<typeof findRelevantDocumentChunksForQueries>;
const getDocumentEmbeddingIndexingProgressMock = getDocumentEmbeddingIndexingProgress as jest.MockedFunction<typeof getDocumentEmbeddingIndexingProgress>;
const anthropicMock = Anthropic as jest.MockedClass<typeof Anthropic>;

const question = {
  id: "question_1",
  key: "governing_law",
  label: "Governing Law",
  prompt: "Identify governing law.",
  riskGuidance: "Flag missing or unclear governing law.",
  position: 1
};

const chunk = {
  id: "chunk_1",
  documentId: "doc_123",
  content: "This Agreement shall be governed by New York law.",
  pageNumber: 4,
  section: "Governing Law",
  position: 12,
  similarity: 0.91
};

type FixtureQuestion = typeof question;

function buildOversizedOwnedDocumentChunks(): Array<Omit<typeof chunk, "similarity">> {
  return [
    {
      id: "oversized_chunk_1",
      documentId: "doc_123",
      content: "Oversized checklist context. ".repeat(2_500),
      pageNumber: 1,
      section: "Large Document",
      position: 1
    }
  ];
}

function findFixtureSentence(documentText: string, quote: string): string {
  const normalizedQuote = quote.replace(/\s+/g, " ").trim();
  return documentText
    .split(/(?<=\.)\s+/)
    .find((sentence) => sentence.replace(/\s+/g, " ").includes(normalizedQuote))
    ?? documentText;
}

function buildFixtureQuestions(expectedFindings: Array<{ questionKey: string; requiredCitationQuote: string }>): FixtureQuestion[] {
  return expectedFindings.map((expected, index) => ({
    id: `fixture_question_${index + 1}`,
    key: expected.questionKey,
    label: expected.questionKey.replace(/_/g, " "),
    prompt: `Evaluate ${expected.questionKey}.`,
    riskGuidance: `Require support from: ${expected.requiredCitationQuote}`,
    position: index + 1
  }));
}

function buildChecklistQuestionQuery(questionRecord: Pick<FixtureQuestion, "label" | "prompt"> & { riskGuidance: string | null }): string {
  return [questionRecord.label, questionRecord.prompt, questionRecord.riskGuidance].filter(Boolean).join("\n");
}

function getClaudeRequestText(request: unknown): string {
  if (typeof request !== "object" || request === null || !("messages" in request)) {
    return "";
  }

  const messages = (request as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) {
    return "";
  }

  return messages
    .map((message) => {
      if (typeof message !== "object" || message === null || !("content" in message)) {
        return "";
      }

      const content = (message as { content?: unknown }).content;
      return typeof content === "string" ? content : "";
    })
    .join("\n");
}

function claudeText(text: string): { content: { type: "text"; text: string }[] } {
  return {
    content: [
      {
        type: "text",
        text
      }
    ]
  };
}

function claudeJson(value: unknown): { content: { type: "text"; text: string }[] } {
  return claudeText(JSON.stringify(value));
}

function supportedCitationJson(): { content: { type: "text"; text: string }[] } {
  return claudeJson({
    supported: true,
    unsupportedReason: null
  });
}

function unsupportedCitationJson(reason = "The finding overstates what the cited evidence proves."): { content: { type: "text"; text: string }[] } {
  return claudeJson({
    supported: false,
    unsupportedReason: reason
  });
}

function isCitationSupportRequest(request: unknown): boolean {
  return getClaudeRequestText(request).includes("Verify one checklist finding using only the cited evidence.");
}

function isCitationSupportBatchRequest(request: unknown): boolean {
  return getClaudeRequestText(request).includes("Verify multiple checklist findings using only each finding's cited evidence.");
}

function isBatchFindingRequest(request: unknown): boolean {
  return getClaudeRequestText(request).includes("Evaluate multiple checklist questions for one owned document");
}

function isItemFindingRequest(request: unknown): boolean {
  return getClaudeRequestText(request).includes("Evaluate one checklist question using only the provided document sources.");
}

function getBatchQuestionIds(request: unknown): string[] {
  return [...getClaudeRequestText(request).matchAll(/"id":"([^"]+)"/g)]
    .map((match) => match[1])
    .filter((questionId): questionId is string => typeof questionId === "string");
}

function getBatchSourcePack(request: unknown): Record<string, unknown> {
  const promptText = getClaudeRequestText(request);
  const match = promptText.match(/<source_pack_json>\n([\s\S]+?)\n<\/source_pack_json>/);
  if (!match?.[1]) {
    return {};
  }

  const parsed: unknown = JSON.parse(match[1]);
  return isRecord(parsed) ? parsed : {};
}

function getBatchSourcePackSources(request: unknown): unknown[] {
  const sourcePack = getBatchSourcePack(request);
  return Array.isArray(sourcePack.sources) ? sourcePack.sources : [];
}

function getBatchSourcePackQuestions(request: unknown): unknown[] {
  const sourcePack = getBatchSourcePack(request);
  return Array.isArray(sourcePack.questions) ? sourcePack.questions : [];
}

function getBatchQuestionSourceIndexes(request: unknown, questionId: string): number[] {
  const questionPack = getBatchSourcePackQuestions(request)
    .find((packedQuestion) => isRecord(packedQuestion) && packedQuestion.id === questionId);
  if (!isRecord(questionPack) || !Array.isArray(questionPack.sourceIndexes)) {
    return [];
  }

  return questionPack.sourceIndexes.filter((sourceIndex): sourceIndex is number => typeof sourceIndex === "number");
}

function normalizeBatchFindingCitationsForQuestion(finding: Record<string, unknown>, request: unknown, questionId: string): Record<string, unknown> {
  if (!Array.isArray(finding.citations)) {
    return finding;
  }

  const allowedSourceIndexes = getBatchQuestionSourceIndexes(request, questionId);
  const fallbackSourceIndex = allowedSourceIndexes[0];
  if (fallbackSourceIndex === undefined) {
    return finding;
  }

  return {
    ...finding,
    citations: finding.citations.map((citation) => {
      if (!isRecord(citation) || typeof citation.sourceIndex !== "number" || allowedSourceIndexes.includes(citation.sourceIndex)) {
        return citation;
      }

      return {
        ...citation,
        sourceIndex: fallbackSourceIndex
      };
    })
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const UNSUPPORTED_ANTHROPIC_STRUCTURED_OUTPUT_SCHEMA_KEYS = [
  "maximum",
  "maxItems",
  "maxLength",
  "minimum",
  "minLength"
] as const;

function collectObjectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectObjectKeys(item, keys);
    }
    return keys;
  }

  if (!isRecord(value)) {
    return keys;
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    keys.add(key);
    collectObjectKeys(nestedValue, keys);
  }

  return keys;
}

function getAnthropicOutputConfigSchema(request: unknown): unknown {
  if (!isRecord(request) || !isRecord(request.output_config) || !isRecord(request.output_config.format)) {
    return null;
  }

  return request.output_config.format.schema;
}

function expectProviderCompatibleStructuredOutputSchema(request: unknown): void {
  if (isRecord(request) && isRecord(request.output_config) && isRecord(request.output_config.format)) {
    expect(request.output_config.format).not.toHaveProperty("parse");
  }

  const schema = getAnthropicOutputConfigSchema(request);
  expect(schema).toEqual(expect.objectContaining({
    type: "object"
  }));

  const schemaKeys = collectObjectKeys(schema);
  for (const unsupportedKey of UNSUPPORTED_ANTHROPIC_STRUCTURED_OUTPUT_SCHEMA_KEYS) {
    expect(schemaKeys).not.toContain(unsupportedKey);
  }
}

function mockFindingWithSupportedCitations(finding: unknown): void {
  mockMessagesCreate.mockImplementation(async (request: unknown) => {
    if (isCitationSupportBatchRequest(request)) {
      return claudeJson({
        results: getBatchQuestionIds(request).map((questionId) => ({
          questionId,
          supported: true,
          unsupportedReason: null
        }))
      });
    }

    if (isCitationSupportRequest(request)) {
      return supportedCitationJson();
    }

    if (isBatchFindingRequest(request)) {
      const findingRecord = isRecord(finding) ? finding : {};
      return claudeJson({
        results: getBatchQuestionIds(request).map((questionId) => ({
          questionId,
          ...normalizeBatchFindingCitationsForQuestion(findingRecord, request, questionId)
        }))
      });
    }

    return claudeJson(finding);
  });
}

function buildDocument(overrides: Partial<Document> = {}): Document {
  return {
    id: "doc_123",
    userId: "user_123",
    projectId: null,
    fileName: "contract.pdf",
    displayName: "contract.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    storagePath: "user_123/doc_123/contract.pdf",
    status: "EXTRACTED",
    documentType: "CONTRACT",
    description: null,
    rawText: "This Agreement shall be governed by New York law.",
    pageCount: 4,
    failureReason: null,
    processingRunId: null,
    uploadRequestId: null,
    uploadCompletedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-06-17T10:00:00.000Z"),
    updatedAt: new Date("2026-06-17T10:00:00.000Z"),
    ...overrides
  };
}

function buildRunRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "run_123",
    documentId: "doc_123",
    userId: "user_123",
    status: "COMPLETED",
    lockToken: "lock_123",
    failureReason: null,
    totalQuestions: 1,
    completedQuestions: 1,
    verifiedFindingCount: 1,
    missingEvidenceCount: 0,
    citationSupportRate: 1,
    averageConfidence: 0.94,
    startedAt: new Date("2026-06-17T10:00:00.000Z"),
    completedAt: new Date("2026-06-17T10:02:00.000Z"),
    failedAt: null,
    createdAt: new Date("2026-06-17T10:00:00.000Z"),
    updatedAt: new Date("2026-06-17T10:02:00.000Z"),
    template: {
      id: "template_123",
      key: "contract_review_standard",
      name: "Contract Review - Standard",
      version: 1
    },
    findings: [
      {
        id: "finding_123",
        status: "FOUND",
        executionStatus: "COMPLETED",
        riskLevel: "NONE",
        answer: "New York law applies.",
        rationale: "The clause names New York.",
        confidence: 0.94,
        modelJson: {
          citationSupportMode: "deterministic_verified",
          finding: {
            confidence: 0.94
          },
          citationSupport: {
            mode: "deterministic_verified",
            supported: true,
            unsupportedReason: null
          }
        },
        citationQuoteVerified: true,
        evidenceMissing: false,
        qualityIssues: [],
        reviewerStatus: "PENDING",
        reviewerNote: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: new Date("2026-06-17T10:01:00.000Z"),
        updatedAt: new Date("2026-06-17T10:01:00.000Z"),
        question,
        citations: [
          {
            id: "citation_123",
            documentId: "doc_123",
            chunkId: "chunk_1",
            citationIndex: 1,
            quotedText: "This Agreement shall be governed by New York law.",
            pageNumber: 4,
            section: "Governing Law",
            chunkPosition: 12,
            chunkContentHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            relevanceScore: 0.91,
            verified: true
          }
        ]
      }
    ],
    ...overrides
  };
}

function buildProjectRunRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "project_run_123",
    projectId: "project_123",
    userId: "user_123",
    status: "RUNNING",
    failureReason: null,
    totalDocuments: 1,
    completedDocuments: 0,
    failedDocuments: 0,
    totalQuestions: 1,
    completedQuestions: 0,
    verifiedFindingCount: 0,
    missingEvidenceCount: 0,
    citationSupportRate: null,
    averageConfidence: null,
    startedAt: new Date("2026-06-29T12:00:00.000Z"),
    completedAt: null,
    failedAt: null,
    createdAt: new Date("2026-06-29T12:00:00.000Z"),
    updatedAt: new Date("2026-06-29T12:00:00.000Z"),
    template: {
      id: "template_123",
      key: "contract_review_standard",
      name: "Contract Review - Standard",
      version: 1
    },
    documents: [
      {
        id: "project_run_document_123",
        projectRunId: "project_run_123",
        projectId: "project_123",
        documentId: "doc_123",
        document: {
          fileName: "contract.pdf",
          displayName: "Contract.pdf"
        },
        projectDocumentId: "membership_123",
        documentRunId: null,
        userId: "user_123",
        status: "RUNNING",
        failureReason: null,
        totalQuestions: 1,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null,
        startedAt: new Date("2026-06-29T12:00:00.000Z"),
        completedAt: null,
        failedAt: null,
        createdAt: new Date("2026-06-29T12:00:00.000Z"),
        updatedAt: new Date("2026-06-29T12:00:00.000Z")
      }
    ],
    ...overrides
  };
}

function buildProjectRunDocumentRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...(buildProjectRunRecord().documents as Record<string, unknown>[])[0],
    ...overrides
  };
}

function getRecordString(record: Record<string, unknown> | undefined, key: string): string | null {
  const value = record?.[key];
  return typeof value === "string" ? value : null;
}

function buildProjectPlannerJson(input: {
  documents: Array<{ documentId: string; projectDocumentId: string }>;
  questions: Array<{
    id: string;
    key: string;
    label: string;
    prompt: string;
    riskGuidance: string | null;
    position: number;
  }>;
}): Record<string, unknown> {
  const cells = input.documents.flatMap((document, documentIndex) =>
    input.questions.map((plannerQuestion, questionIndex) => ({
      key: `${document.projectDocumentId}:${plannerQuestion.id}`,
      documentId: document.documentId,
      projectDocumentId: document.projectDocumentId,
      questionId: plannerQuestion.id,
      questionKey: plannerQuestion.key,
      documentPosition: documentIndex + 1,
      questionPosition: plannerQuestion.position,
      cellPosition: documentIndex * input.questions.length + questionIndex + 1
    }))
  );

  return {
    scope: "project",
    documents: input.documents,
    questions: input.questions,
    plannedCellCount: cells.length,
    cells,
    checklist: {
      questions: input.questions,
      tasks: input.questions.map((plannerQuestion) => ({
        questionId: plannerQuestion.id,
        questionKey: plannerQuestion.key,
        label: plannerQuestion.label,
        query: buildChecklistQuestionQuery(plannerQuestion)
      }))
    }
  };
}

function buildProjectMatrixSourceFinding(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const baseFinding = (buildRunRecord().findings as Record<string, unknown>[])[0];
  const citations = ((baseFinding?.citations as Record<string, unknown>[] | undefined) ?? []).map((citation) => ({
    ...citation,
    chunk: {
      documentId: citation.documentId
    }
  }));

  return {
    ...baseFinding,
    citations,
    ...overrides
  };
}

function buildProjectMatrixSourceFindings(count: number): Record<string, unknown>[] {
  const baseCitation = ((buildProjectMatrixSourceFinding().citations as Record<string, unknown>[] | undefined) ?? [])[0] ?? {};

  return Array.from({ length: count }, (_, index) => {
    const questionId = `question_${index + 1}`;
    const findingId = `finding_${index + 1}`;

    return buildProjectMatrixSourceFinding({
      id: findingId,
      questionId,
      question: {
        ...question,
        id: questionId,
        key: `question_key_${index + 1}`,
        label: `Question ${index + 1}`,
        position: index + 1
      },
      citations: [
        {
          ...baseCitation,
          id: `citation_${index + 1}`,
          findingId,
          citationIndex: 1,
          chunk: {
            documentId: "doc_123"
          }
        }
      ]
    });
  });
}

function buildProjectMatrixCellRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const sourceFinding = buildProjectMatrixSourceFinding();
  const sourceCitations = (sourceFinding.citations as Record<string, unknown>[]) ?? [];

  return {
    id: "project_cell_123",
    projectRunId: "project_run_123",
    projectRunDocumentId: "project_run_document_123",
    projectId: "project_123",
    projectDocumentId: "membership_123",
    documentId: "doc_123",
    sourceFindingId: "finding_123",
    questionId: "question_1",
    status: "FOUND",
    executionStatus: "COMPLETED",
    riskLevel: "NONE",
    answer: "New York law applies.",
    rationale: "The clause names New York.",
    confidence: 0.94,
    modelJson: {
      finding: {
        confidence: 0.94
      }
    },
    citationQuoteVerified: true,
    evidenceMissing: false,
    qualityIssues: [],
    reviewerStatus: "PENDING",
    reviewerNote: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date("2026-06-29T12:01:00.000Z"),
    updatedAt: new Date("2026-06-29T12:01:00.000Z"),
    question,
    _count: {
      evidence: sourceCitations.length
    },
    evidence: sourceCitations.map((citation, index) => ({
      id: `project_cell_evidence_${index + 1}`,
      cellId: "project_cell_123",
      projectRunId: "project_run_123",
      projectRunDocumentId: "project_run_document_123",
      projectId: "project_123",
      projectDocumentId: "membership_123",
      documentId: citation.documentId,
      chunkId: citation.chunkId,
      citationIndex: citation.citationIndex,
      quotedText: citation.quotedText,
      pageNumber: citation.pageNumber,
      section: citation.section,
      chunkPosition: citation.chunkPosition,
      chunkContentHash: citation.chunkContentHash,
      relevanceScore: citation.relevanceScore,
      verified: citation.verified,
      createdAt: new Date("2026-06-29T12:01:00.000Z")
    })),
    ...overrides
  };
}

function buildWorkflowTraceEventRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "trace_1",
    userId: "user_123",
    projectId: "project_123",
    projectRunId: "project_run_123",
    projectRunDocumentId: "project_run_document_123",
    projectDocumentId: "membership_123",
    documentId: "doc_123",
    documentRunId: "run_123",
    sourceFindingId: "finding_123",
    projectMatrixCellId: "project_cell_123",
    questionId: "question_1",
    eventType: "RETRIEVAL",
    status: "COMPLETED",
    sequence: 30,
    title: "Retrieved source evidence",
    summary: "1 cited source chunk was persisted for this cell.",
    metadata: {
      citationCount: 1
    },
    dedupeKey: "project-matrix-cell:project_cell_123:30:RETRIEVAL",
    occurredAt: new Date("2026-06-29T12:01:00.000Z"),
    createdAt: new Date("2026-06-29T12:01:00.000Z"),
    ...overrides
  };
}

function getCreateManyRows(args?: { data?: Record<string, unknown> | Record<string, unknown>[] }): Record<string, unknown>[] {
  if (!args?.data) {
    return [];
  }

  return Array.isArray(args.data) ? args.data : [args.data];
}

type PrismaMocks = {
  tx: {
    $queryRaw: jest.Mock;
    project: {
      findFirst: jest.Mock;
      upsert: jest.Mock;
    };
    projectDocument: {
      findMany: jest.Mock;
      upsert: jest.Mock;
    };
    checklistTemplate: {
      findUnique: jest.Mock;
      upsert: jest.Mock;
    };
    checklistQuestion: {
      findMany: jest.Mock;
      upsert: jest.Mock;
    };
    projectChecklistRun: {
      create: jest.Mock;
      findFirst: jest.Mock;
    };
    checklistFinding: {
      create: jest.Mock;
    };
    checklistRun: {
      create: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
    };
    projectChecklistRunDocument: {
      upsert: jest.Mock;
    };
    projectMatrixCell: {
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    projectMatrixCellEvidence: {
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
    };
    auditEvent: {
      create: jest.Mock;
    };
    workflowTraceEvent: {
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
      findMany: jest.Mock;
      upsert: jest.Mock;
      update: jest.Mock;
    };
  };
  prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    project: {
      findFirst: jest.Mock;
    };
    projectDocument: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
    checklistTemplate: {
      findFirst: jest.Mock;
    };
    documentChunk: {
      count: jest.Mock;
      findMany: jest.Mock;
    };
    checklistQuestion: {
      findMany: jest.Mock;
    };
    checklistRun: {
      create: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
      findFirst: jest.Mock;
    };
    projectChecklistRun: {
      create: jest.Mock;
      updateMany: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
    projectChecklistRunDocument: {
      create?: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
    };
    checklistFinding: {
      create: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
    projectMatrixCell: {
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    projectMatrixCellEvidence: {
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
    };
    auditEvent: {
      create: jest.Mock;
    };
    workflowTraceEvent: {
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
      findMany: jest.Mock;
      upsert: jest.Mock;
      update: jest.Mock;
    };
    workflowPhaseTiming: {
      upsert: jest.Mock;
    };
  };
};

function mockPrisma(overrides: Partial<PrismaMocks["prisma"]> = {}): PrismaMocks {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: "run_123" }]),
    project: {
      findFirst: jest.fn().mockResolvedValue({ id: "project_123" }),
      upsert: jest.fn().mockResolvedValue({
        id: "project_123",
        userId: "user_123",
        isImplicit: true
      })
    },
    projectDocument: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: "membership_123",
          documentId: "doc_123"
        }
      ]),
      upsert: jest.fn().mockResolvedValue({
        id: "membership_123",
        documentId: "doc_123"
      })
    },
    checklistTemplate: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({
        id: "template_123",
        key: "contract_review_standard",
        name: "Contract Review - Standard",
        version: 1
      })
    },
    checklistQuestion: {
      findMany: jest.fn().mockResolvedValue([question]),
      upsert: jest.fn().mockResolvedValue({})
    },
    projectChecklistRun: {
      create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
      findFirst: jest.fn(async (args?: { where?: Record<string, unknown> }) => (
        getRecordString(args?.where, "activeRunKey") ? null : { id: "project_run_123" }
      ))
    },
    checklistFinding: {
      create: jest.fn().mockResolvedValue({})
    },
    checklistRun: {
      create: jest.fn().mockResolvedValue({ id: "run_123" }),
      findFirst: jest.fn().mockResolvedValue({ id: "run_123" }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 })
    },
    projectChecklistRunDocument: {
      upsert: jest.fn().mockResolvedValue({ id: "project_run_document_123" })
    },
    projectMatrixCell: {
      create: jest.fn().mockResolvedValue({ id: "project_cell_123" }),
      createManyAndReturn: jest.fn(async (args?: { data?: Record<string, unknown> | Record<string, unknown>[] }) =>
        getCreateManyRows(args).map((row) => ({
          id: row.id ?? "project_cell_123",
          questionId: row.questionId ?? "question_1"
        }))
      ),
      findMany: jest.fn().mockResolvedValue([{
        id: "project_cell_123",
        questionId: "question_1",
        sourceFinding: buildProjectMatrixSourceFinding()
      }]),
      findFirst: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(async (args?: { data?: Record<string, unknown> }) => buildProjectMatrixCellRecord(args?.data ?? {}))
    },
    projectMatrixCellEvidence: {
      create: jest.fn().mockResolvedValue({}),
      createManyAndReturn: jest.fn(async (args?: { data?: Record<string, unknown> | Record<string, unknown>[] }) =>
        getCreateManyRows(args).map((row) => ({
          cellId: row.cellId ?? "project_cell_123"
        }))
      )
    },
    auditEvent: {
      create: jest.fn().mockResolvedValue({})
    },
    workflowTraceEvent: {
      create: jest.fn().mockResolvedValue({}),
      createManyAndReturn: jest.fn(async (args?: { data?: Record<string, unknown> | Record<string, unknown>[] }) =>
        getCreateManyRows(args).map((row) => ({
          dedupeKey: row.dedupeKey ?? null
        }))
      ),
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({})
    }
  };
  const defaultPrisma = {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([
      { documentId: "doc_123", status: "EXTRACTED", totalChunkCount: 1, unembeddedChunkCount: 0, indexedChunkCount: 1 },
      { documentId: "doc_456", status: "EXTRACTED", totalChunkCount: 1, unembeddedChunkCount: 0, indexedChunkCount: 1 },
      { documentId: "doc_remaining", status: "EXTRACTED", totalChunkCount: 1, unembeddedChunkCount: 0, indexedChunkCount: 1 },
      ...Array.from({ length: 10 }, (_, index) => ({
        documentId: `doc_${index + 1}`,
        status: "EXTRACTED",
        totalChunkCount: 1,
        unembeddedChunkCount: 0,
        indexedChunkCount: 1
      }))
    ]),
    project: {
      findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
    },
    projectDocument: {
      findFirst: jest.fn().mockResolvedValue({
        id: "membership_123"
      }),
      findMany: jest.fn().mockResolvedValue([
        {
          id: "membership_123",
          documentId: "doc_123",
          document: {
            fileName: "contract.pdf",
            displayName: "Contract.pdf",
            documentType: "CONTRACT"
          }
        }
      ])
    },
    checklistTemplate: {
      findFirst: jest.fn().mockResolvedValue({
        questions: [question]
      })
    },
    documentChunk: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([chunk])
    },
    checklistQuestion: {
      findMany: jest.fn().mockResolvedValue([question])
    },
    checklistRun: {
      create: jest.fn().mockResolvedValue({ id: "run_123" }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn(async (args?: { where?: Record<string, unknown> }) => (
        getRecordString(args?.where, "activeRunKey") ? null : buildRunRecord()
      ))
    },
    projectChecklistRun: {
      create: tx.projectChecklistRun.create,
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn(async (args?: { where?: Record<string, unknown> }) => (
        getRecordString(args?.where, "activeRunKey") ? null : buildProjectRunRecord()
      )),
      findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
    },
    projectChecklistRunDocument: {
      findMany: jest.fn().mockResolvedValue((buildProjectRunRecord().documents as Record<string, unknown>[])),
      findFirst: jest.fn().mockResolvedValue((buildProjectRunRecord().documents as Record<string, unknown>[])[0]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 })
    },
    checklistFinding: {
      create: tx.checklistFinding.create,
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0]),
      update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
    },
    projectMatrixCell: {
      create: tx.projectMatrixCell.create,
      createManyAndReturn: tx.projectMatrixCell.createManyAndReturn,
      findMany: tx.projectMatrixCell.findMany,
      findFirst: tx.projectMatrixCell.findFirst,
      updateMany: tx.projectMatrixCell.updateMany,
      update: tx.projectMatrixCell.update
    },
    projectMatrixCellEvidence: {
      create: tx.projectMatrixCellEvidence.create,
      createManyAndReturn: tx.projectMatrixCellEvidence.createManyAndReturn
    },
    auditEvent: {
      create: jest.fn().mockResolvedValue({})
    },
    workflowTraceEvent: {
      create: jest.fn().mockResolvedValue({}),
      createManyAndReturn: tx.workflowTraceEvent.createManyAndReturn,
      findMany: jest.fn().mockResolvedValue([]),
      upsert: tx.workflowTraceEvent.upsert,
      update: tx.workflowTraceEvent.update
    },
    workflowPhaseTiming: {
      upsert: jest.fn().mockResolvedValue({})
    }
  };
  const prisma = {
    ...defaultPrisma,
    ...overrides,
    project: {
      ...defaultPrisma.project,
      ...(overrides.project ?? {})
    },
    projectDocument: {
      ...defaultPrisma.projectDocument,
      ...(overrides.projectDocument ?? {})
    },
    checklistTemplate: {
      ...defaultPrisma.checklistTemplate,
      ...(overrides.checklistTemplate ?? {})
    },
    documentChunk: {
      ...defaultPrisma.documentChunk,
      ...(overrides.documentChunk ?? {})
    },
    checklistQuestion: {
      ...defaultPrisma.checklistQuestion,
      ...(overrides.checklistQuestion ?? {})
    },
    checklistRun: {
      ...defaultPrisma.checklistRun,
      ...(overrides.checklistRun ?? {})
    },
    projectChecklistRun: {
      ...defaultPrisma.projectChecklistRun,
      ...(overrides.projectChecklistRun ?? {})
    },
    projectChecklistRunDocument: {
      ...defaultPrisma.projectChecklistRunDocument,
      ...(overrides.projectChecklistRunDocument ?? {})
    },
    checklistFinding: {
      ...defaultPrisma.checklistFinding,
      ...(overrides.checklistFinding ?? {})
    },
    projectMatrixCell: {
      ...defaultPrisma.projectMatrixCell,
      ...(overrides.projectMatrixCell ?? {})
    },
    projectMatrixCellEvidence: {
      ...defaultPrisma.projectMatrixCellEvidence,
      ...(overrides.projectMatrixCellEvidence ?? {})
    },
    auditEvent: {
      ...defaultPrisma.auditEvent,
      ...(overrides.auditEvent ?? {})
    },
    workflowTraceEvent: {
      ...defaultPrisma.workflowTraceEvent,
      ...(overrides.workflowTraceEvent ?? {})
    },
    workflowPhaseTiming: {
      ...defaultPrisma.workflowPhaseTiming,
      ...(overrides.workflowPhaseTiming ?? {})
    }
  };
  prisma.$transaction.mockImplementation(async (callback: (transaction: typeof tx) => Promise<unknown>) =>
    callback({
      ...tx,
      checklistRun: prisma.checklistRun,
      projectMatrixCell: prisma.projectMatrixCell,
      projectMatrixCellEvidence: prisma.projectMatrixCellEvidence,
      auditEvent: prisma.auditEvent,
      workflowTraceEvent: prisma.workflowTraceEvent
    })
  );

  getPrismaMock.mockReturnValue(prisma as unknown as ReturnType<typeof getPrisma>);
  return { tx, prisma };
}

beforeEach(() => {
  anthropicMock.mockClear();
  mockMessagesCreate.mockReset();
  getEnvMock.mockReset();
  getEnvMock.mockReturnValue({
    DATABASE_URL: "postgresql://user:pass@localhost:5432/app",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    SUPABASE_STORAGE_BUCKET: "documents",
    ANTHROPIC_API_KEY: "anthropic-key",
    ANTHROPIC_MODEL: "claude-sonnet-4-6",
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "aws-key",
    AWS_SECRET_ACCESS_KEY: "aws-secret",
    INNGEST_EVENT_KEY: "inngest-event",
    INNGEST_SIGNING_KEY: "inngest-signing"
  });
  getPrismaMock.mockReset();
  getOwnedDocumentMock.mockReset();
  getOwnedDocumentMock.mockResolvedValue(buildDocument());
  getDocumentEmbeddingIndexingProgressMock.mockReset();
  getDocumentEmbeddingIndexingProgressMock.mockResolvedValue({
    totalChunkCount: 1,
    unembeddedChunkCount: 0,
    indexedChunkCount: 1
  });
  findRelevantDocumentChunksMock.mockReset();
  findRelevantDocumentChunksMock.mockResolvedValue([chunk]);
  findRelevantDocumentChunksForQueriesMock.mockReset();
  findRelevantDocumentChunksForQueriesMock.mockImplementation(async (input) => input.queries.map(() => [chunk]));
  recordAuditEventMock.mockReset();
  recordAuditEventMock.mockResolvedValue(undefined);
});

describe("checklist service", () => {
  function mockProjectChecklistDocumentExecution(input: {
    documentCount: number;
    completedDocumentIds?: ReadonlySet<string>;
    queuedDocumentIds?: ReadonlySet<string>;
    startingDocumentIds?: ReadonlySet<string>;
    failingDocumentIds?: ReadonlySet<string>;
    documentStartDelayMs?: number;
  }): {
    prisma: PrismaMocks["prisma"];
    projectDocuments: () => Record<string, unknown>[];
    maxActiveDocumentStartCount: () => number;
  } {
    const failingDocumentIds = input.failingDocumentIds ?? new Set<string>();
    const projectDocuments = Array.from({ length: input.documentCount }, (_, index) => {
      const documentId = `doc_${index + 1}`;
      const completed = input.completedDocumentIds?.has(documentId) ?? false;
      const queued = input.queuedDocumentIds?.has(documentId) ?? false;
      const starting = input.startingDocumentIds?.has(documentId) ?? false;

      return buildProjectRunDocumentRecord({
        id: `project_run_document_${index + 1}`,
        documentId,
        projectDocumentId: `membership_${index + 1}`,
        documentRunId: completed ? `run_${documentId}` : null,
        status: completed ? "COMPLETED" : queued ? "QUEUED" : starting ? "STARTING_CHECKLIST" : "RUNNING_CHECKLIST",
        completedQuestions: completed ? 1 : 0,
        verifiedFindingCount: completed ? 1 : 0,
        missingEvidenceCount: 0,
        citationSupportRate: completed ? 1 : null,
        averageConfidence: completed ? 0.94 : null,
        startedAt: completed || (!queued && !starting) ? new Date("2026-06-29T12:00:00.000Z") : null,
        completedAt: completed ? new Date("2026-06-29T12:02:00.000Z") : null
      });
    });
    const projectDocumentState = new Map(projectDocuments.map((document) => [String(document.id), { ...document }]));
    const checklistRunState = new Map<string, Record<string, unknown>>();
    let activeDocumentStartCount = 0;
    let maxActiveDocumentStartCount = 0;

    const currentProjectDocuments = (): Record<string, unknown>[] =>
      projectDocuments.map((document) => projectDocumentState.get(String(document.id)) ?? document);
    const sumDocumentMetric = (documents: Record<string, unknown>[], key: string): number =>
      documents.reduce((sum, document) => {
        const value = document[key];
        return typeof value === "number" ? sum + value : sum;
      }, 0);
    const buildCurrentProjectRun = (): Record<string, unknown> => {
      const documents = currentProjectDocuments();
      const completedDocuments = documents.filter((document) => document.status === "COMPLETED").length;
      const failedDocuments = documents.filter((document) => document.status === "FAILED").length;
      const hasPendingDocuments = documents.some((document) => document.status !== "COMPLETED" && document.status !== "FAILED");

      return buildProjectRunRecord({
        status: hasPendingDocuments ? "RUNNING" : failedDocuments > 0 ? "FAILED" : "COMPLETED",
        failureReason: failedDocuments > 0
          ? `${failedDocuments} project checklist member document${failedDocuments === 1 ? "" : "s"} failed.`
          : null,
        totalDocuments: input.documentCount,
        completedDocuments,
        failedDocuments,
        totalQuestions: input.documentCount,
        completedQuestions: sumDocumentMetric(documents, "completedQuestions"),
        verifiedFindingCount: sumDocumentMetric(documents, "verifiedFindingCount"),
        missingEvidenceCount: sumDocumentMetric(documents, "missingEvidenceCount"),
        citationSupportRate: completedDocuments > 0 ? 1 : null,
        averageConfidence: completedDocuments > 0 ? 0.94 : null,
        documents
      });
    };

    getOwnedDocumentMock.mockImplementation(async (documentId, userId) => {
      if (failingDocumentIds.has(documentId)) {
        throw new AppError("Document failed intentionally.", "CONFLICT", 409);
      }

      return buildDocument({
        id: documentId,
        userId
      });
    });
    findRelevantDocumentChunksForQueriesMock.mockImplementation(async (request) =>
      request.queries.map(() => [
        {
          ...chunk,
          id: `chunk_${request.documentId}`,
          documentId: request.documentId
        }
      ])
    );
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    const checklistRunCreate = jest.fn(async (args?: { data?: Record<string, unknown> }) => {
      const documentId = getRecordString(args?.data, "documentId") ?? "doc_unknown";
      activeDocumentStartCount += 1;
      maxActiveDocumentStartCount = Math.max(maxActiveDocumentStartCount, activeDocumentStartCount);
      await new Promise((resolve) => {
        setTimeout(resolve, input.documentStartDelayMs ?? 0);
      });
      activeDocumentStartCount -= 1;

      const runId = `run_${documentId}`;
      checklistRunState.set(runId, buildRunRecord({
        id: runId,
        documentId,
        status: "RUNNING",
        totalQuestions: 1,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null,
        completedAt: null,
        failedAt: null,
        findings: []
      }));

      return {
        id: runId
      };
    });
    const checklistRunUpdateMany = jest.fn(async (args?: { where?: Record<string, unknown>; data?: Record<string, unknown> }) => {
      const runId = getRecordString(args?.where, "id");
      if (runId && checklistRunState.has(runId)) {
        checklistRunState.set(runId, {
          ...checklistRunState.get(runId),
          ...(args?.data ?? {}),
          updatedAt: new Date("2026-06-29T12:03:00.000Z")
        });
      }

      return {
        count: 1
      };
    });
    const checklistRunFindFirst = jest.fn(async (args?: { where?: Record<string, unknown> }) => {
      if (getRecordString(args?.where, "activeRunKey")) {
        return null;
      }

      const runId = getRecordString(args?.where, "id") ?? "run_doc_1";
      return checklistRunState.get(runId) ?? buildRunRecord({
        id: runId,
        documentId: runId.replace(/^run_/, "")
      });
    });
    const projectChecklistRunDocumentUpdateMany = jest.fn(async (args?: { where?: Record<string, unknown>; data?: Record<string, unknown> }) => {
      const documentId = getRecordString(args?.where, "id");
      const existing = documentId ? projectDocumentState.get(documentId) : null;
      if (documentId && existing) {
        projectDocumentState.set(documentId, {
          ...existing,
          ...(args?.data ?? {}),
          updatedAt: new Date("2026-06-29T12:03:00.000Z")
        });
      }

      return {
        count: existing ? 1 : 0
      };
    });
    const sourceCitation = ((buildProjectMatrixSourceFinding().citations as Record<string, unknown>[])[0]) ?? {};
    const checklistFindingFindMany = jest.fn(async (args?: { where?: Record<string, unknown>; select?: Record<string, unknown> }) => {
      const select = args?.select;

      if (select?.questionId === true) {
        return [];
      }

      if (select?.citationQuoteVerified === true && !("question" in select)) {
        return [
          {
            citationQuoteVerified: true,
            evidenceMissing: false,
            confidence: 0.94
          }
        ];
      }

      const documentId = getRecordString(args?.where, "documentId") ?? "doc_1";
      const runId = getRecordString(args?.where, "runId") ?? `run_${documentId}`;

      return [
        buildProjectMatrixSourceFinding({
          id: `finding_${runId}`,
          documentId,
          citations: [
            {
              ...sourceCitation,
              id: `citation_${runId}`,
              documentId,
              chunkId: `chunk_${documentId}`,
              chunk: {
                documentId
              }
            }
          ]
        })
      ];
    });
    const { prisma } = mockPrisma({
      checklistRun: {
        create: checklistRunCreate,
        updateMany: checklistRunUpdateMany,
        update: jest.fn().mockResolvedValue({}),
        findFirst: checklistRunFindFirst
      },
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn(async (args?: { select?: Record<string, unknown> }) => {
          if (args?.select?.lockToken === true) {
            return {
              id: "project_run_123",
              projectId: "project_123",
              userId: "user_123",
              lockToken: "project_lock_123",
              template: {
                id: "template_123",
                key: "contract_review_standard",
                version: 1
              }
            };
          }

          if (args?.select?.projectId === true && Object.keys(args.select).length === 1) {
            return {
              projectId: "project_123"
            };
          }

          return buildCurrentProjectRun();
        }),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn(async () => currentProjectDocuments()),
        findFirst: jest.fn(async (args?: { where?: Record<string, unknown> }) => {
          const documentId = getRecordString(args?.where, "id");
          return documentId ? projectDocumentState.get(documentId) ?? null : null;
        }),
        updateMany: projectChecklistRunDocumentUpdateMany
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: checklistFindingFindMany,
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);

    return {
      prisma,
      projectDocuments: currentProjectDocuments,
      maxActiveDocumentStartCount: () => maxActiveDocumentStartCount
    };
  }

  it("maps checklist work with a bounded concurrency limit", async () => {
    let activeCount = 0;
    let maxActiveCount = 0;

    const results = await mapWithBoundedConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
      activeCount += 1;
      maxActiveCount = Math.max(maxActiveCount, activeCount);
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      activeCount -= 1;
      return item * 2;
    });

    expect(results).toEqual([2, 4, 6, 8, 10]);
    expect(maxActiveCount).toBeLessThanOrEqual(2);
    expect(maxActiveCount).toBeGreaterThan(1);
  });

  it("executes project checklist documents with bounded concurrency instead of serially", async () => {
    const documentCount = PROJECT_CHECKLIST_DOCUMENT_CONCURRENCY + 1;
    const execution = mockProjectChecklistDocumentExecution({
      documentCount,
      documentStartDelayMs: 10
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED",
      completedDocuments: documentCount,
      failedDocuments: 0,
      completedQuestions: documentCount
    });

    expect(execution.prisma.checklistRun.create).toHaveBeenCalledTimes(documentCount);
    expect(execution.maxActiveDocumentStartCount()).toBeGreaterThan(1);
    expect(execution.maxActiveDocumentStartCount()).toBeLessThanOrEqual(PROJECT_CHECKLIST_DOCUMENT_CONCURRENCY);
    expect(execution.prisma.projectChecklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        completedDocuments: documentCount,
        failedDocuments: 0,
        completedQuestions: documentCount
      })
    }));
  });

  it("executes fresh queued project checklist documents and marks them running when started", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 2,
      queuedDocumentIds: new Set(["doc_1", "doc_2"])
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED",
      completedDocuments: 2,
      failedDocuments: 0,
      completedQuestions: 2
    });

    expect(execution.prisma.checklistRun.create).toHaveBeenCalledTimes(2);
    for (const documentIndex of [1, 2]) {
      expect(execution.prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          id: `project_run_document_${documentIndex}`,
          projectRunId: "project_run_123"
        }),
        data: expect.objectContaining({
          status: "RUNNING_CHECKLIST",
          documentRunId: `run_doc_${documentIndex}`,
          startedAt: expect.any(Date)
        })
      }));
    }
  });

  it("schedules one project document event for each executable snapshot", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 3,
      completedDocumentIds: new Set(["doc_1"]),
      queuedDocumentIds: new Set(["doc_2", "doc_3"])
    });
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);

    await expect(runProjectChecklist({
      runId: "project_run_123",
      userId: "user_123",
      enqueueDocumentRun
    })).resolves.toMatchObject({
      id: "project_run_123"
    });

    expect(enqueueDocumentRun).toHaveBeenCalledTimes(2);
    expect(enqueueDocumentRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_2",
      documentId: "doc_2",
      userId: "user_123"
    });
    expect(enqueueDocumentRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_3",
      documentId: "doc_3",
      userId: "user_123"
    });
    expect(execution.prisma.checklistRun.create).not.toHaveBeenCalled();
    expect(execution.prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_run_document_2",
        projectRunId: "project_run_123"
      }),
      data: expect.objectContaining({
        status: "STARTING_CHECKLIST"
      })
    }));

    const firstStartingWriteOrder = execution.prisma.projectChecklistRunDocument.updateMany.mock.invocationCallOrder[0];
    const firstEnqueueOrder = enqueueDocumentRun.mock.invocationCallOrder[0];
    expect(firstStartingWriteOrder).toBeLessThan(firstEnqueueOrder);
  });

  it("does not fail the scheduler when project run finalization already released its lock", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 3,
      completedDocumentIds: new Set(["doc_1"]),
      queuedDocumentIds: new Set(["doc_2", "doc_3"])
    });
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);
    const projectChecklistRunFindFirst = execution.prisma.projectChecklistRun.findFirst.getMockImplementation();
    let projectRunFinalized = false;

    execution.prisma.projectChecklistRun.updateMany.mockReset();
    execution.prisma.projectChecklistRun.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 })
      .mockImplementationOnce(async () => {
        projectRunFinalized = true;
        return { count: 0 };
      });
    execution.prisma.projectChecklistRun.findFirst.mockImplementation(async (args?: {
      where?: Record<string, unknown>;
      select?: Record<string, unknown>;
    }) => {
      if (args?.select?.id === true && args.where?.lockToken === null) {
        return { id: "project_run_123" };
      }

      if (projectRunFinalized && args?.select?.lockToken !== true) {
        return buildProjectRunRecord({
          status: "COMPLETED",
          completedDocuments: 3,
          completedQuestions: 3,
          verifiedFindingCount: 3,
          citationSupportRate: 1,
          averageConfidence: 0.94,
          completedAt: new Date("2026-06-29T12:03:00.000Z"),
          documents: execution.projectDocuments()
        });
      }

      return projectChecklistRunFindFirst?.(args) ?? null;
    });

    await expect(runProjectChecklist({
      runId: "project_run_123",
      userId: "user_123",
      enqueueDocumentRun
    })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED"
    });

    expect(execution.prisma.projectChecklistRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_run_123",
        lockToken: null,
        status: {
          in: ["COMPLETED", "FAILED"]
        }
      }),
      select: {
        id: true
      }
    }));
  });

  it("only schedules queued project documents up to the available active document budget", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 5,
      completedDocumentIds: new Set(["doc_1"]),
      queuedDocumentIds: new Set(["doc_4", "doc_5"])
    });
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);

    await expect(runProjectChecklist({
      runId: "project_run_123",
      userId: "user_123",
      enqueueDocumentRun
    })).resolves.toMatchObject({
      id: "project_run_123",
      status: "RUNNING"
    });

    expect(enqueueDocumentRun).toHaveBeenCalledTimes(2);
    expect(enqueueDocumentRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_4",
      documentId: "doc_4",
      userId: "user_123"
    });
    expect(enqueueDocumentRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_5",
      documentId: "doc_5",
      userId: "user_123"
    });
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_2",
        status: "RUNNING_CHECKLIST"
      }),
      expect.objectContaining({
        id: "project_run_document_3",
        status: "RUNNING_CHECKLIST"
      }),
      expect.objectContaining({
        id: "project_run_document_4",
        status: "STARTING_CHECKLIST"
      }),
      expect.objectContaining({
        id: "project_run_document_5",
        status: "STARTING_CHECKLIST"
      })
    ]));
  });

  it("re-enqueues starting project documents even when no project slots are free", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: PROJECT_CHECKLIST_DOCUMENT_CONCURRENCY + 1,
      startingDocumentIds: new Set(["doc_1", "doc_2", "doc_3"]),
      queuedDocumentIds: new Set(["doc_4"])
    });
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);

    await expect(runProjectChecklist({
      runId: "project_run_123",
      userId: "user_123",
      enqueueDocumentRun
    })).resolves.toMatchObject({
      id: "project_run_123",
      status: "RUNNING"
    });

    expect(enqueueDocumentRun).toHaveBeenCalledTimes(3);
    for (const documentIndex of [1, 2, 3]) {
      expect(enqueueDocumentRun).toHaveBeenCalledWith({
        projectId: "project_123",
        runId: "project_run_123",
        projectRunDocumentId: `project_run_document_${documentIndex}`,
        documentId: `doc_${documentIndex}`,
        userId: "user_123"
      });
    }
    expect(enqueueDocumentRun).not.toHaveBeenCalledWith(expect.objectContaining({
      projectRunDocumentId: "project_run_document_4"
    }));
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_4",
        status: "QUEUED"
      })
    ]));
  });

  it("caps starting document re-enqueues when persisted active rows exceed the project budget", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 6,
      startingDocumentIds: new Set(["doc_3", "doc_4", "doc_5"]),
      queuedDocumentIds: new Set(["doc_6"])
    });
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);

    await expect(runProjectChecklist({
      runId: "project_run_123",
      userId: "user_123",
      enqueueDocumentRun
    })).resolves.toMatchObject({
      id: "project_run_123",
      status: "RUNNING"
    });

    expect(enqueueDocumentRun).toHaveBeenCalledTimes(3);
    for (const documentIndex of [3, 4, 5]) {
      expect(enqueueDocumentRun).toHaveBeenCalledWith({
        projectId: "project_123",
        runId: "project_run_123",
        projectRunDocumentId: `project_run_document_${documentIndex}`,
        documentId: `doc_${documentIndex}`,
        userId: "user_123"
      });
    }
    expect(enqueueDocumentRun).not.toHaveBeenCalledWith(expect.objectContaining({
      projectRunDocumentId: "project_run_document_6"
    }));
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_6",
        status: "QUEUED"
      })
    ]));
  });

  it("processes only the targeted project checklist document event", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 2,
      queuedDocumentIds: new Set(["doc_1", "doc_2"])
    });

    await expect(runProjectChecklistDocument({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_2",
      documentId: "doc_2",
      userId: "user_123"
    })).resolves.toMatchObject({
      id: "project_run_document_2",
      documentId: "doc_2",
      status: "COMPLETED"
    });

    expect(execution.prisma.checklistRun.create).toHaveBeenCalledTimes(1);
    expect(execution.prisma.checklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        documentId: "doc_2"
      })
    }));
    expect(execution.prisma.checklistRun.create).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        documentId: "doc_1"
      })
    }));
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_1",
        documentId: "doc_1",
        status: "QUEUED"
      }),
      expect.objectContaining({
        id: "project_run_document_2",
        documentId: "doc_2",
        status: "COMPLETED"
      })
    ]));
  });

  it("re-drives the project scheduler after a document worker frees a project slot", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 2,
      queuedDocumentIds: new Set(["doc_1", "doc_2"])
    });
    const enqueueProjectRun = jest.fn().mockResolvedValue(undefined);

    await expect(runProjectChecklistDocument({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_1",
      documentId: "doc_1",
      userId: "user_123",
      enqueueProjectRun
    })).resolves.toMatchObject({
      id: "project_run_document_1",
      documentId: "doc_1",
      status: "COMPLETED"
    });

    expect(enqueueProjectRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      userId: "user_123"
    });
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_2",
        status: "QUEUED"
      })
    ]));
  });

  it("defers a project checklist document instead of failing when indexing readiness races the worker", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 1,
      queuedDocumentIds: new Set(["doc_1"])
    });
    const enqueueProjectRun = jest.fn().mockResolvedValue(undefined);
    getDocumentEmbeddingIndexingProgressMock.mockResolvedValueOnce({
      totalChunkCount: 127,
      unembeddedChunkCount: 1,
      indexedChunkCount: 126
    });

    await expect(runProjectChecklistDocument({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_1",
      documentId: "doc_1",
      userId: "user_123",
      enqueueProjectRun
    })).resolves.toMatchObject({
      id: "project_run_document_1",
      documentId: "doc_1",
      documentRunId: null,
      status: "QUEUED",
      failureReason: null,
      completedQuestions: 0
    });

    expect(execution.prisma.checklistRun.create).not.toHaveBeenCalled();
    expect(execution.prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_run_document_1",
        projectRunId: "project_run_123"
      }),
      data: expect.objectContaining({
        documentRunId: null,
        status: "QUEUED",
        failureReason: null,
        completedQuestions: 0,
        verifiedFindingCount: 0,
        missingEvidenceCount: 0,
        citationSupportRate: null,
        averageConfidence: null,
        startedAt: null,
        completedAt: null,
        failedAt: null
      })
    }));
    expect(execution.prisma.projectChecklistRunDocument.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
    expect(execution.prisma.projectChecklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
    expect(enqueueProjectRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      userId: "user_123"
    });
  });

  it("keeps project document work retryable when the underlying checklist run is locked", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 1,
      queuedDocumentIds: new Set(["doc_1"])
    });
    execution.prisma.checklistRun.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(runProjectChecklistDocument({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_1",
      documentId: "doc_1",
      userId: "user_123"
    })).rejects.toMatchObject({
      code: "CONFLICT"
    });

    expect(execution.prisma.projectChecklistRunDocument.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
  });

  it("treats duplicate project checklist document events as idempotent while another worker owns the row", async () => {
    const startedDocument = buildProjectRunDocumentRecord({
      id: "project_run_document_1",
      documentId: "doc_1",
      status: "STARTING_CHECKLIST",
      startedAt: new Date("2026-06-29T12:00:00.000Z")
    });
    const { prisma } = mockPrisma({
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([startedDocument]),
        findFirst: jest.fn().mockResolvedValue(startedDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 0 })
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_doc_1" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          id: "run_doc_1",
          documentId: "doc_1"
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(runProjectChecklistDocument({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_1",
      documentId: "doc_1",
      userId: "user_123"
    })).resolves.toMatchObject({
      id: "project_run_document_1",
      status: "STARTING_CHECKLIST"
    });

    expect(prisma.checklistRun.create).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(prisma.projectChecklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
  });

  it("heartbeats the project checklist run lock while a member document is still executing", async () => {
    jest.useFakeTimers();

    try {
      const execution = mockProjectChecklistDocumentExecution({
        documentCount: 1,
        documentStartDelayMs: PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS + 1000
      });

      const runPromise = runProjectChecklist({ runId: "project_run_123", userId: "user_123" });
      await jest.advanceTimersByTimeAsync(PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS);

      const heartbeatCalls = execution.prisma.projectChecklistRun.updateMany.mock.calls.filter(([args]) => {
        const data = (args as { data?: Record<string, unknown> } | undefined)?.data;
        return data !== undefined
          && Object.keys(data).length === 1
          && data.lockExpiresAt instanceof Date;
      });

      expect(heartbeatCalls).toHaveLength(1);
      expect(heartbeatCalls[0]?.[0]).toEqual({
        where: {
          id: "project_run_123",
          lockToken: "project_lock_123",
          status: "RUNNING"
        },
        data: {
          lockExpiresAt: expect.any(Date)
        }
      });

      await jest.advanceTimersByTimeAsync(1000);
      await expect(runPromise).resolves.toMatchObject({
        id: "project_run_123",
        status: "COMPLETED",
        completedDocuments: 1
      });
      await jest.advanceTimersByTimeAsync(PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS);

      const heartbeatCallsAfterCompletion = execution.prisma.projectChecklistRun.updateMany.mock.calls.filter(([args]) => {
        const data = (args as { data?: Record<string, unknown> } | undefined)?.data;
        return data !== undefined
          && Object.keys(data).length === 1
          && data.lockExpiresAt instanceof Date;
      });
      expect(heartbeatCallsAfterCompletion).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("aborts project checklist execution when heartbeat loses the project run lock", async () => {
    jest.useFakeTimers();

    try {
      const execution = mockProjectChecklistDocumentExecution({
        documentCount: 1,
        documentStartDelayMs: PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS * 2
      });
      execution.prisma.projectChecklistRun.updateMany.mockReset();
      execution.prisma.projectChecklistRun.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      const runPromise = runProjectChecklist({ runId: "project_run_123", userId: "user_123" });
      await jest.advanceTimersByTimeAsync(PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS);

      await expect(runPromise).rejects.toMatchObject({
        code: "CONFLICT"
      });

      await jest.advanceTimersByTimeAsync(PROJECT_CHECKLIST_RUN_HEARTBEAT_INTERVAL_MS);

      expect(execution.prisma.projectChecklistRunDocument.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED"
        })
      }));
      expect(execution.prisma.projectChecklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED"
        })
      }));
      expect(execution.prisma.projectChecklistRun.updateMany).toHaveBeenNthCalledWith(2, {
        where: {
          id: "project_run_123",
          lockToken: "project_lock_123",
          status: "RUNNING"
        },
        data: {
          lockExpiresAt: expect.any(Date)
        }
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not rerun already completed project checklist documents on retry", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 3,
      completedDocumentIds: new Set(["doc_1"]),
      documentStartDelayMs: 5
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED",
      completedDocuments: 3,
      failedDocuments: 0,
      completedQuestions: 3
    });

    expect(execution.prisma.checklistRun.create).toHaveBeenCalledTimes(2);
    expect(execution.prisma.checklistRun.create).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        documentId: "doc_1"
      })
    }));
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_1",
        documentId: "doc_1",
        documentRunId: "run_doc_1",
        status: "COMPLETED",
        completedQuestions: 1
      })
    ]));
  });

  it("preserves completed project checklist documents when another document fails", async () => {
    const execution = mockProjectChecklistDocumentExecution({
      documentCount: 3,
      failingDocumentIds: new Set(["doc_2"]),
      documentStartDelayMs: 5
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "FAILED",
      completedDocuments: 2,
      failedDocuments: 1,
      completedQuestions: 2,
      failureReason: "1 project checklist member document failed."
    });

    expect(execution.prisma.checklistRun.create).toHaveBeenCalledTimes(2);
    expect(execution.projectDocuments()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "project_run_document_1",
        status: "COMPLETED",
        completedQuestions: 1
      }),
      expect.objectContaining({
        id: "project_run_document_2",
        status: "FAILED",
        failureReason: "Document failed intentionally."
      }),
      expect.objectContaining({
        id: "project_run_document_3",
        status: "COMPLETED",
        completedQuestions: 1
      })
    ]));
    expect(execution.prisma.projectChecklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "1 project checklist member document failed.",
        completedDocuments: 2,
        failedDocuments: 1,
        completedQuestions: 2
      })
    }));
  });

  it("starts a persisted checklist run without evaluating questions inline", async () => {
    const { tx, prisma } = mockPrisma();

    await expect(startDocumentChecklistRun({ documentId: "doc_123", userId: "user_123" })).resolves.toMatchObject({
      reused: false,
      run: {
        id: "run_123",
        status: "COMPLETED"
      }
    });

    expect(prisma.checklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        documentId: "doc_123",
        userId: "user_123",
        status: "RUNNING",
        activeRunKey: "checklist:user_123:doc_123:template_123",
        totalQuestions: 1
      })
    }));
    expect(tx.project.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        userId: "user_123",
        isImplicit: true,
        archivedAt: null
      }),
      update: expect.objectContaining({
        isImplicit: true,
        archivedAt: null
      })
    }));
    expect(tx.projectChecklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        projectId: "project_123",
        userId: "user_123",
        activeRunKey: "project-checklist:user_123:project_123:template_123",
        totalDocuments: 1,
        totalQuestions: 1,
        documents: {
          create: [
            expect.objectContaining({
              documentId: "doc_123",
              projectDocumentId: "membership_123"
            })
          ]
        }
      })
    }));
    expect(tx.projectChecklistRunDocument.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        projectRunId_documentId: {
          projectRunId: "project_run_123",
          documentId: "doc_123"
        }
      },
      update: expect.objectContaining({
        documentRunId: "run_123",
        status: "RUNNING_CHECKLIST"
      })
    }));
    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
  });

  it("reuses the raced active checklist run when duplicate document events hit the active-run key", async () => {
    let activeRunLookupCount = 0;
    const checklistRunFindFirst = jest.fn(async (args?: { where?: Record<string, unknown> }) => {
      if (getRecordString(args?.where, "activeRunKey")) {
        activeRunLookupCount += 1;
        return activeRunLookupCount === 1 ? null : { id: "run_raced" };
      }

      return buildRunRecord({
        id: "run_raced"
      });
    });
    const { prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockRejectedValue({ code: "P2002" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: checklistRunFindFirst
      }
    });

    await expect(startDocumentChecklistRun({ documentId: "doc_123", userId: "user_123" })).resolves.toMatchObject({
      reused: true,
      run: {
        id: "run_raced"
      }
    });

    expect(prisma.checklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        activeRunKey: "checklist:user_123:doc_123:template_123"
      })
    }));
    expect(checklistRunFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        activeRunKey: "checklist:user_123:doc_123:template_123",
        userId: "user_123"
      })
    }));
    expect(checklistRunFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "run_raced",
        userId: "user_123"
      })
    }));
  });

  it("starts a project checklist run for an owned project using project document memberships", async () => {
    const { tx, prisma } = mockPrisma();
    prisma.projectDocument.findMany.mockResolvedValue([
      {
        id: "membership_123",
        documentId: "doc_123"
      },
      {
        id: "membership_456",
        documentId: "doc_456"
      }
    ]);
    prisma.projectChecklistRun.findFirst.mockResolvedValue(buildProjectRunRecord({
      totalDocuments: 2,
      totalQuestions: 2,
      documents: [
        ...(buildProjectRunRecord().documents as Record<string, unknown>[]),
        {
          ...(buildProjectRunRecord().documents as Record<string, unknown>[])[0],
          id: "project_run_document_456",
          documentId: "doc_456",
          projectDocumentId: "membership_456"
        }
      ]
    }));

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      reused: false,
      run: {
        id: "project_run_123",
        projectId: "project_123",
        totalDocuments: 2,
        totalQuestions: 2
      }
    });

    expect(prisma.project.findFirst).toHaveBeenCalledWith({
      where: {
        id: "project_123",
        userId: "user_123",
        isImplicit: false,
        archivedAt: null
      },
      select: {
        id: true
      }
    });
    expect(prisma.projectDocument.findMany).toHaveBeenCalledWith({
      where: {
        projectId: "project_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        document: {
          userId: "user_123",
          archivedAt: null
        }
      },
      select: {
        id: true,
        documentId: true
      },
      orderBy: {
        createdAt: "asc"
      }
    });
    expect(tx.projectChecklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        projectId: "project_123",
        userId: "user_123",
        status: "RUNNING",
        activeRunKey: "project-checklist:user_123:project_123:template_123",
        totalDocuments: 2,
        totalQuestions: 2,
        documents: {
          create: [
            expect.objectContaining({
              documentId: "doc_123",
              projectDocumentId: "membership_123"
            }),
            expect.objectContaining({
              documentId: "doc_456",
              projectDocumentId: "membership_456"
            })
          ]
        }
      })
    }));
    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
  });

  it("reuses an active project checklist run before attempting the unique insert", async () => {
    const { tx, prisma } = mockPrisma();
    tx.projectChecklistRun.findFirst.mockResolvedValueOnce({ id: "project_run_active" });
    prisma.projectChecklistRun.findFirst.mockResolvedValue(buildProjectRunRecord({
      id: "project_run_active"
    }));

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      reused: true,
      run: {
        id: "project_run_active",
        projectId: "project_123"
      }
    });

    expect(tx.projectChecklistRun.findFirst).toHaveBeenCalledWith({
      where: {
        activeRunKey: "project-checklist:user_123:project_123:template_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        }
      },
      select: {
        id: true
      }
    });
    expect(tx.projectChecklistRun.create).not.toHaveBeenCalled();
  });

  it("reuses a project checklist run that wins a concurrent active-run insert race", async () => {
    const { tx, prisma } = mockPrisma();
    tx.projectChecklistRun.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "project_run_raced" });
    tx.projectChecklistRun.create.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), {
      code: "P2002"
    }));
    prisma.projectChecklistRun.findFirst.mockResolvedValue(buildProjectRunRecord({
      id: "project_run_raced"
    }));

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      reused: true,
      run: {
        id: "project_run_raced",
        projectId: "project_123"
      }
    });

    expect(tx.projectChecklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        activeRunKey: "project-checklist:user_123:project_123:template_123"
      })
    }));
    expect(tx.projectChecklistRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        activeRunKey: "project-checklist:user_123:project_123:template_123",
        userId: "user_123"
      })
    }));
  });

  it("starts future project checklist runs from current project document memberships only", async () => {
    const { tx, prisma } = mockPrisma();
    prisma.projectDocument.findMany.mockResolvedValue([
      {
        id: "membership_remaining",
        documentId: "doc_remaining"
      }
    ]);

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      reused: false,
      run: {
        id: "project_run_123",
        totalDocuments: 1,
        totalQuestions: 1
      }
    });

    expect(prisma.projectDocument.findMany).toHaveBeenCalledWith({
      where: {
        projectId: "project_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        document: {
          userId: "user_123",
          archivedAt: null
        }
      },
      select: {
        id: true,
        documentId: true
      },
      orderBy: {
        createdAt: "asc"
      }
    });
    expect(tx.projectChecklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        totalDocuments: 1,
        totalQuestions: 1,
        documents: {
          create: [
            expect.objectContaining({
              documentId: "doc_remaining",
              projectDocumentId: "membership_remaining"
            })
          ]
        },
        plannerJson: expect.objectContaining({
          documents: [
            {
              documentId: "doc_remaining",
              projectDocumentId: "membership_remaining"
            }
          ]
        })
      })
    }));
    expect(tx.projectChecklistRun.create).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        plannerJson: expect.objectContaining({
          documents: expect.arrayContaining([
            expect.objectContaining({
              documentId: "doc_removed"
            })
          ])
        })
      })
    }));
  });

  it("snapshots a complete 10 document by 10 question project matrix plan", async () => {
    const questions = Array.from({ length: 10 }, (_, index) => ({
      ...question,
      id: `question_${index + 1}`,
      key: `question_${index + 1}`,
      label: `Question ${index + 1}`,
      prompt: `Evaluate question ${index + 1}.`,
      riskGuidance: `Risk guidance ${index + 1}.`,
      position: index + 1
    }));
    const memberships = Array.from({ length: 10 }, (_, index) => ({
      id: `membership_${index + 1}`,
      documentId: `doc_${index + 1}`
    }));
    const { tx, prisma } = mockPrisma();
    tx.checklistQuestion.findMany.mockResolvedValue(questions);
    prisma.projectDocument.findMany.mockResolvedValue(memberships);
    prisma.projectChecklistRun.findFirst.mockResolvedValue(buildProjectRunRecord({
      totalDocuments: 10,
      totalQuestions: 100,
      documents: memberships.map((membership, index) => ({
        ...(buildProjectRunRecord().documents as Record<string, unknown>[])[0],
        id: `project_run_document_${index + 1}`,
        documentId: membership.documentId,
        projectDocumentId: membership.id,
        totalQuestions: 10
      }))
    }));

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      reused: false,
      run: {
        id: "project_run_123",
        totalDocuments: 10,
        totalQuestions: 100,
        documents: expect.arrayContaining([
          expect.objectContaining({
            documentId: "doc_1",
            projectDocumentId: "membership_1",
            totalQuestions: 10
          })
        ])
      }
    });

    expect(tx.projectChecklistRun.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        totalDocuments: 10,
        totalQuestions: 100,
        plannerJson: expect.objectContaining({
          scope: "project",
          plannedCellCount: 100,
          documents: expect.arrayContaining([
            {
              documentId: "doc_1",
              projectDocumentId: "membership_1"
            }
          ]),
          questions: expect.arrayContaining([
            expect.objectContaining({
              id: "question_1",
              key: "question_1",
              prompt: "Evaluate question 1.",
              riskGuidance: "Risk guidance 1.",
              position: 1
            })
          ]),
          cells: expect.arrayContaining([
            expect.objectContaining({
              key: "membership_1:question_1",
              documentId: "doc_1",
              projectDocumentId: "membership_1",
              questionId: "question_1",
              cellPosition: 1
            }),
            expect.objectContaining({
              key: "membership_10:question_10",
              documentId: "doc_10",
              projectDocumentId: "membership_10",
              questionId: "question_10",
              cellPosition: 100
            })
          ]),
          checklist: expect.objectContaining({
            questions: expect.arrayContaining([
              expect.objectContaining({
                id: "question_10",
                prompt: "Evaluate question 10."
              })
            ]),
            tasks: expect.arrayContaining([
              expect.objectContaining({
                questionId: "question_1",
                query: "Question 1\nEvaluate question 1.\nRisk guidance 1."
              })
            ])
          })
        }),
        documents: {
          create: memberships.map((membership) => expect.objectContaining({
            documentId: membership.documentId,
            projectDocumentId: membership.id,
            totalQuestions: 10
          }))
        }
      })
    }));
  });

  it("rejects project checklist start for another user's project", async () => {
    const { tx, prisma } = mockPrisma();
    prisma.project.findFirst.mockResolvedValue(null);

    await expect(startProjectChecklistRun({ projectId: "project_456", userId: "user_123" })).rejects.toMatchObject({
      code: "NOT_FOUND"
    });
    expect(prisma.projectDocument.findMany).not.toHaveBeenCalled();
    expect(tx.projectChecklistRun.create).not.toHaveBeenCalled();
  });

  it("returns a controlled conflict when a project has no member documents", async () => {
    const { tx, prisma } = mockPrisma();
    prisma.projectDocument.findMany.mockResolvedValue([]);

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409
    });
    expect(tx.projectChecklistRun.create).not.toHaveBeenCalled();
  });

  it("blocks project checklist start until every member document is checklist ready", async () => {
    const { tx, prisma } = mockPrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        documentId: "doc_123",
        status: "EXTRACTED",
        totalChunkCount: 129,
        unembeddedChunkCount: 1
      }
    ]);

    await expect(startProjectChecklistRun({ projectId: "project_123", userId: "user_123" })).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
      message: "Project checklist is available after all project documents finish extraction and indexing."
    });

    expect(getOwnedDocumentMock).not.toHaveBeenCalled();
    expect(tx.checklistTemplate.upsert).not.toHaveBeenCalled();
    expect(tx.projectChecklistRun.create).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
  });

  it("lists project checklist runs scoped to the owned project", async () => {
    const { prisma } = mockPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          id: "project_run_123",
          projectId: "project_123",
          userId: "user_123",
          plannerJson: {},
          templateId: "template_123",
          templateKey: "contract_review_standard",
          templateName: "Contract Review - Standard",
          templateVersion: 1,
          status: "RUNNING",
          failureReason: null,
          totalDocuments: 1,
          completedDocuments: 0,
          failedDocuments: 0,
          totalQuestions: 1,
          completedQuestions: 0,
          verifiedFindingCount: 0,
          missingEvidenceCount: 0,
          citationSupportRate: null,
          averageConfidence: null,
          lockedAt: null,
          startedAt: new Date("2026-06-29T12:00:00.000Z"),
          completedAt: null,
          failedAt: null,
          createdAt: new Date("2026-06-29T12:00:00.000Z"),
          updatedAt: new Date("2026-06-29T12:00:00.000Z")
        }
      ])
      .mockResolvedValueOnce([
        {
          id: "project_run_document_123",
          projectRunId: "project_run_123",
          projectId: "project_123",
          documentId: "doc_123",
          documentFileName: "contract.pdf",
          documentDisplayName: "Contract.pdf",
          projectDocumentId: "membership_123",
          documentRunId: null,
          userId: "user_123",
          status: "RUNNING_CHECKLIST",
          failureReason: null,
          totalQuestions: 1,
          completedQuestions: 0,
          verifiedFindingCount: 0,
          missingEvidenceCount: 0,
          citationSupportRate: null,
          averageConfidence: null,
          startedAt: new Date("2026-06-29T12:00:00.000Z"),
          completedAt: null,
          failedAt: null,
          createdAt: new Date("2026-06-29T12:00:00.000Z"),
          updatedAt: new Date("2026-06-29T12:00:00.000Z")
        }
      ]);

    await expect(listProjectChecklistRunsForProject({ projectId: "project_123", userId: "user_123" })).resolves.toEqual([
      expect.objectContaining({
        id: "project_run_123",
        projectId: "project_123"
      })
    ]);

    expect(prisma.project.findFirst).toHaveBeenCalledWith({
      where: {
        id: "project_123",
        userId: "user_123",
        isImplicit: false,
        archivedAt: null
      },
      select: {
        id: true
      }
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.projectChecklistRun.findMany).not.toHaveBeenCalled();
  });

  it("denies project checklist run listing for another user's project", async () => {
    const { prisma } = mockPrisma({
      project: {
        findFirst: jest.fn().mockResolvedValue(null)
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(listProjectChecklistRunsForProject({ projectId: "project_456", userId: "user_123" })).rejects.toMatchObject({
      code: "NOT_FOUND"
    });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.projectChecklistRun.findMany).not.toHaveBeenCalled();
  });

  it("marks unqueued project checklist runs and snapshot documents failed with consistent metrics", async () => {
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        findFirst: jest.fn().mockResolvedValue(buildProjectRunRecord({
          totalDocuments: 2,
          completedDocuments: 0
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 2 })
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(failUnqueuedProjectChecklistRun({
      runId: "project_run_123",
      userId: "user_123",
      reason: "Checklist run could not be queued. Please try again."
    })).resolves.toBeUndefined();

    expect(prisma.projectChecklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: "project_run_123",
        userId: "user_123",
        status: "RUNNING",
        lockedAt: null,
        lockExpiresAt: null,
        lockToken: null
      },
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "Checklist run could not be queued. Please try again.",
        failedDocuments: 2,
        activeRunKey: null,
        lockedAt: null,
        lockExpiresAt: null,
        lockToken: null,
        failedAt: expect.any(Date)
      })
    }));
    expect(prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith({
      where: {
        projectRunId: "project_run_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        document: {
          userId: "user_123",
          archivedAt: null
        },
        projectRun: {
          userId: "user_123",
          project: {
            userId: "user_123",
            archivedAt: null
          }
        },
        status: {
          in: [
            "QUEUED",
            "STARTING_CHECKLIST",
            "RUNNING_CHECKLIST",
            "CHECKLIST_COMPLETED",
            "MATRIX_PERSISTING"
          ]
        }
      },
      data: {
        status: "FAILED",
        failureReason: "Checklist run could not be queued. Please try again.",
        failedAt: expect.any(Date)
      }
    });
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user_123",
      documentId: null,
      action: "CHECKLIST_RUN_FAILED",
      metadata: expect.objectContaining({
        projectRunId: "project_run_123",
        projectId: "project_123",
        phase: "queue"
      })
    }));
  });

  it("returns typed project matrix data for the latest owned project checklist run", async () => {
    const matrixRunDocument = {
      ...(buildProjectRunRecord().documents as Record<string, unknown>[])[0],
      status: "COMPLETED",
      documentRunId: "run_123",
      document: {
        fileName: "contract.pdf",
        displayName: "Contract.pdf",
        documentType: "CONTRACT"
      },
      matrixCells: [buildProjectMatrixCellRecord({ evidence: undefined })]
    };
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(buildProjectRunRecord({
          status: "COMPLETED",
          completedDocuments: 1,
          completedQuestions: 1,
          documents: [matrixRunDocument]
        })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(getProjectMatrixData({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      projectId: "project_123",
      run: {
        id: "project_run_123",
        runState: "complete"
      },
      runState: "complete",
      questions: [
        {
          id: "question_1",
          key: "governing_law"
        }
      ],
      rows: [
        {
          projectRunDocumentId: "project_run_document_123",
          documentId: "doc_123",
          documentDisplayName: "Contract.pdf",
          runState: "complete",
          plannedCellCount: 1,
          generatedCellCount: 1,
          missingCellCount: 0,
          cells: [
            {
              id: "project_cell_123",
              sourceFindingId: "finding_123",
              evidenceCount: 1,
              verifiedEvidenceCount: 1,
              evidence: []
            }
          ]
        }
      ],
      plannedCellCount: 1,
      generatedCellCount: 1,
      missingCellCount: 0
    });

    expect(prisma.project.findFirst).toHaveBeenCalledWith({
      where: {
        id: "project_123",
        userId: "user_123",
        isImplicit: false,
        archivedAt: null
      },
      select: {
        id: true
      }
    });
    expect(prisma.projectChecklistRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        projectId: "project_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        }
      },
      orderBy: {
        createdAt: "desc"
      },
      select: expect.objectContaining({
        documents: expect.objectContaining({
          select: expect.objectContaining({
            matrixCells: expect.objectContaining({
              select: expect.objectContaining({
                _count: {
                  select: {
                    evidence: true
                  }
                }
              }),
              where: expect.objectContaining({
                project: {
                  userId: "user_123",
                  archivedAt: null
                },
                document: {
                  userId: "user_123",
                  archivedAt: null
                },
                projectRun: expect.objectContaining({
                  projectId: "project_123",
                  userId: "user_123"
                }),
                projectRunDocument: expect.objectContaining({
                  projectId: "project_123",
                  userId: "user_123"
                })
              })
            })
          })
        })
      })
    }));
    expect(prisma.projectDocument.findMany).not.toHaveBeenCalled();
  });

  it("loads a 10 by 10 project matrix through one bounded project-run query shape", async () => {
    const questions = Array.from({ length: 10 }, (_, index) => ({
      ...question,
      id: `question_${index + 1}`,
      key: `question_${index + 1}`,
      label: `Question ${index + 1}`,
      position: index + 1
    }));
    const documents = Array.from({ length: 10 }, (_, documentIndex) => ({
      ...(buildProjectRunRecord().documents as Record<string, unknown>[])[0],
      id: `project_run_document_${documentIndex + 1}`,
      documentId: `doc_${documentIndex + 1}`,
      projectDocumentId: `membership_${documentIndex + 1}`,
      status: "COMPLETED",
      documentRunId: `run_${documentIndex + 1}`,
      completedQuestions: 10,
      document: {
        fileName: `contract-${documentIndex + 1}.pdf`,
        displayName: `Contract ${documentIndex + 1}.pdf`,
        documentType: "CONTRACT"
      },
      matrixCells: questions.map((matrixQuestion, questionIndex) => buildProjectMatrixCellRecord({
        id: `project_cell_${documentIndex + 1}_${questionIndex + 1}`,
        projectRunDocumentId: `project_run_document_${documentIndex + 1}`,
        projectDocumentId: `membership_${documentIndex + 1}`,
        documentId: `doc_${documentIndex + 1}`,
        sourceFindingId: `finding_${documentIndex + 1}_${questionIndex + 1}`,
        question: matrixQuestion,
        _count: {
          evidence: 3
        },
        evidence: undefined
      }))
    }));
    const { prisma } = mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(buildProjectRunRecord({
          status: "COMPLETED",
          totalDocuments: 10,
          completedDocuments: 10,
          totalQuestions: 100,
          completedQuestions: 100,
          documents
        })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      }
    } as Partial<PrismaMocks["prisma"]>);

    const matrix = await getProjectMatrixData({ projectId: "project_123", userId: "user_123" });

    expect(matrix).toMatchObject({
      plannedCellCount: 100,
      generatedCellCount: 100,
      missingCellCount: 0
    });
    expect(matrix.questions).toHaveLength(10);
    expect(matrix.rows).toHaveLength(10);
    expect(matrix.rows.every((row) => row.cells.length === 10)).toBe(true);
    expect(matrix.rows[0]?.cells[0]).toMatchObject({
      evidenceCount: 3,
      verifiedEvidenceCount: 3,
      evidence: []
    });
    expect(prisma.projectChecklistRun.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.checklistQuestion.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.projectMatrixCell.findFirst).not.toHaveBeenCalled();
    expect(prisma.projectChecklistRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        projectId: "project_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        }
      },
      select: expect.objectContaining({
        documents: expect.objectContaining({
          select: expect.objectContaining({
            matrixCells: expect.objectContaining({
              select: expect.not.objectContaining({
                evidence: expect.anything()
              }),
              where: expect.objectContaining({
                projectRun: expect.objectContaining({
                  projectId: "project_123",
                  userId: "user_123"
                }),
                projectRunDocument: expect.objectContaining({
                  projectId: "project_123",
                  userId: "user_123"
                })
              })
            })
          })
        })
      })
    }));
  });

  it("uses checklist question snapshots from the project run planner when the template changes later", async () => {
    const snapshotQuestions = [
      {
        id: "question_snapshot_1",
        key: "governing_law",
        label: "Original Governing Law",
        prompt: "Original prompt.",
        riskGuidance: "Original risk guidance.",
        position: 1
      },
      {
        id: "question_snapshot_2",
        key: "assignment",
        label: "Original Assignment",
        prompt: "Original assignment prompt.",
        riskGuidance: null,
        position: 2
      }
    ];
    const plannerJson = buildProjectPlannerJson({
      documents: [
        {
          documentId: "doc_123",
          projectDocumentId: "membership_123"
        }
      ],
      questions: snapshotQuestions
    });
    const matrixRunDocument = {
      ...(buildProjectRunRecord().documents as Record<string, unknown>[])[0],
      status: "RUNNING",
      document: {
        fileName: "contract.pdf",
        displayName: "Contract.pdf",
        documentType: "CONTRACT"
      },
      matrixCells: [buildProjectMatrixCellRecord({
        question: snapshotQuestions[0]
      })]
    };
    const changedTemplateQuestions = [
      {
        ...question,
        id: "question_new_1",
        key: "changed_question",
        label: "Changed Template Question",
        prompt: "Changed prompt.",
        position: 1
      },
      {
        ...question,
        id: "question_new_2",
        key: "new_question",
        label: "New Template Question",
        prompt: "New prompt.",
        position: 2
      },
      {
        ...question,
        id: "question_new_3",
        key: "extra_question",
        label: "Extra Template Question",
        prompt: "Extra prompt.",
        position: 3
      }
    ];
    const { prisma } = mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(changedTemplateQuestions)
      },
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue(buildProjectRunRecord({
          plannerJson,
          status: "RUNNING",
          totalDocuments: 1,
          totalQuestions: 2,
          completedQuestions: 1,
          documents: [matrixRunDocument]
        })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(getProjectMatrixData({ projectId: "project_123", userId: "user_123" })).resolves.toMatchObject({
      questions: [
        {
          id: "question_snapshot_1",
          key: "governing_law",
          label: "Original Governing Law",
          prompt: "Original prompt.",
          position: 1
        },
        {
          id: "question_snapshot_2",
          key: "assignment",
          label: "Original Assignment",
          prompt: "Original assignment prompt.",
          position: 2
        }
      ],
      rows: [
        expect.objectContaining({
          plannedCellCount: 2,
          generatedCellCount: 1,
          missingCellCount: 1
        })
      ],
      plannedCellCount: 2,
      generatedCellCount: 1,
      missingCellCount: 1
    });

    expect(prisma.checklistQuestion.findMany).not.toHaveBeenCalled();
  });

  it("denies project matrix data for another user's project", async () => {
    const { prisma } = mockPrisma({
      project: {
        findFirst: jest.fn().mockResolvedValue(null)
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(getProjectMatrixData({ projectId: "project_456", userId: "user_123" })).rejects.toMatchObject({
      code: "NOT_FOUND"
    });
    expect(prisma.projectChecklistRun.findFirst).not.toHaveBeenCalled();
  });

  it("returns stable owner-scoped workflow trace events for a project matrix cell", async () => {
    const traceEvents = [
      buildWorkflowTraceEventRecord({
        id: "trace_1",
        eventType: "EXTRACTION",
        status: "COMPLETED",
        sequence: 10,
        title: "Source extraction available"
      }),
      buildWorkflowTraceEventRecord({
        id: "trace_2",
        eventType: "REVIEWER_DECISION",
        status: "COMPLETED",
        sequence: 60,
        title: "Reviewer marked approved"
      })
    ];
    const { prisma } = mockPrisma({
      workflowTraceEvent: {
        create: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue(traceEvents)
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(
      getProjectMatrixCellTrace({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_123"
      })
    ).resolves.toMatchObject([
      {
        id: "trace_1",
        eventType: "EXTRACTION",
        sequence: 10
      },
      {
        id: "trace_2",
        eventType: "REVIEWER_DECISION",
        sequence: 60
      }
    ]);

    expect(prisma.projectMatrixCell.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_cell_123",
        projectId: "project_123",
        project: {
          userId: "user_123",
          archivedAt: null
        }
      })
    }));
    expect(prisma.workflowTraceEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        userId: "user_123",
        projectId: "project_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        projectDocumentId: "membership_123",
        documentId: "doc_123",
        projectMatrixCellId: "project_cell_123"
      },
      orderBy: [
        { sequence: "asc" },
        { occurredAt: "asc" },
        { createdAt: "asc" },
        { id: "asc" }
      ]
    }));
  });

  it("denies project matrix trace lookup when the owner-scoped cell lookup misses", async () => {
    const { prisma } = mockPrisma({
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(
      getProjectMatrixCellTrace({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_456"
      })
    ).rejects.toMatchObject({
      code: "NOT_FOUND"
    });
    expect(prisma.workflowTraceEvent.findMany).not.toHaveBeenCalled();
  });

  it("returns all owner-scoped evidence records for a project matrix cell", async () => {
    const baseEvidence = buildProjectMatrixCellRecord().evidence as Record<string, unknown>[];
    const firstEvidence = baseEvidence[0] ?? {};
    const fullEvidence = [
      ...baseEvidence,
      {
        ...firstEvidence,
        id: "project_cell_evidence_2",
        citationIndex: 2,
        quotedText: "Either party may terminate this Agreement on notice.",
        chunkId: "chunk_2"
      },
      {
        ...firstEvidence,
        id: "project_cell_evidence_3",
        citationIndex: 3,
        quotedText: "The termination right survives renewal.",
        chunkId: "chunk_3"
      }
    ];
    const { prisma } = mockPrisma({
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord({
          _count: {
            evidence: fullEvidence.length
          },
          evidence: fullEvidence
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(
      getProjectMatrixCellEvidence({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_123"
      })
    ).resolves.toMatchObject({
      projectId: "project_123",
      cellId: "project_cell_123",
      evidenceCount: 3,
      verifiedEvidenceCount: 3,
      evidence: [
        expect.objectContaining({ id: "project_cell_evidence_1" }),
        expect.objectContaining({ id: "project_cell_evidence_2" }),
        expect.objectContaining({ id: "project_cell_evidence_3" })
      ]
    });

    const call = prisma.projectMatrixCell.findFirst.mock.calls[0]?.[0] as { select?: { evidence?: Record<string, unknown> } };
    expect(call.select?.evidence).not.toHaveProperty("take");
    expect(prisma.projectMatrixCell.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_cell_123",
        projectId: "project_123",
        project: {
          userId: "user_123",
          archivedAt: null
        }
      })
    }));
  });

  it("denies project matrix evidence lookup when the owner-scoped cell lookup misses", async () => {
    const { prisma } = mockPrisma({
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(
      getProjectMatrixCellEvidence({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_456"
      })
    ).rejects.toMatchObject({
      code: "NOT_FOUND"
    });
    expect(prisma.workflowTraceEvent.findMany).not.toHaveBeenCalled();
  });

  it("creates project matrix cells from completed project member document findings only", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 1,
      missingEvidenceCount: 0,
      citationSupportRate: 1,
      averageConfidence: 0.94,
      completedAt: new Date("2026-06-29T12:02:00.000Z")
    };
    const checklistFindingFindMany = jest.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([buildProjectMatrixSourceFinding()]);
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: checklistFindingFindMany,
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED"
    });

    expect(prisma.projectChecklistRunDocument.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        projectRunId: "project_run_123",
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        document: {
          userId: "user_123",
          archivedAt: null
        },
        projectRun: {
          userId: "user_123",
          project: {
            userId: "user_123",
            archivedAt: null
          }
        }
      }
    }));
    expect(prisma.projectDocument.findFirst).not.toHaveBeenCalled();
    expect(checklistFindingFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        runId: "run_123",
        documentId: "doc_123",
        document: {
          userId: "user_123",
          archivedAt: null
        },
        run: {
          userId: "user_123"
        }
      }
    }));
    expect(prisma.projectMatrixCell.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          projectRunId: "project_run_123",
          projectRunDocumentId: "project_run_document_123",
          projectId: "project_123",
          projectDocumentId: "membership_123",
          documentId: "doc_123",
          sourceFindingId: "finding_123",
          questionId: "question_1",
          status: "FOUND",
          answer: "New York law applies."
        })
      ]),
      skipDuplicates: true
    }));
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          cellId: "project_cell_123",
          projectRunId: "project_run_123",
          projectRunDocumentId: "project_run_document_123",
          projectId: "project_123",
          projectDocumentId: "membership_123",
          documentId: "doc_123",
          chunkId: "chunk_1",
          citationIndex: 1,
          quotedText: "This Agreement shall be governed by New York law.",
          pageNumber: 4,
          section: "Governing Law",
          chunkPosition: 12,
          chunkContentHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        })
      ]),
      skipDuplicates: true
    }));
    expect(prisma.workflowTraceEvent.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          projectMatrixCellId: "project_cell_123",
          eventType: "RETRIEVAL",
          status: "COMPLETED",
          sequence: 30
        }),
        expect.objectContaining({
          projectMatrixCellId: "project_cell_123",
          eventType: "CITATION_VERIFICATION",
          status: "COMPLETED",
          sequence: 50
        })
      ]),
      skipDuplicates: true
    }));
  });

  it("persists large project matrix documents in bounded batches", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 205,
      verifiedFindingCount: 205,
      missingEvidenceCount: 0,
      citationSupportRate: 1,
      averageConfidence: 0.94,
      completedAt: new Date("2026-06-29T12:02:00.000Z")
    };
    const sourceFindings = buildProjectMatrixSourceFindings(205);
    const checklistFindingFindMany = jest.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(sourceFindings);
    const createManyCells = jest.fn(async (args?: { data?: Record<string, unknown> | Record<string, unknown>[] }) =>
      getCreateManyRows(args).map((row) => ({
        id: `project_cell_${String(row.questionId)}`,
        questionId: row.questionId ?? "question_1"
      }))
    );
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 205,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: checklistFindingFindMany,
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      },
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({ id: "project_cell_123" }),
        createManyAndReturn: createManyCells,
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED"
    });

    expect(prisma.projectMatrixCell.createManyAndReturn).toHaveBeenCalledTimes(2);
    expect(getCreateManyRows(prisma.projectMatrixCell.createManyAndReturn.mock.calls[0]?.[0])).toHaveLength(200);
    expect(getCreateManyRows(prisma.projectMatrixCell.createManyAndReturn.mock.calls[1]?.[0])).toHaveLength(5);
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledTimes(2);
    expect(getCreateManyRows(prisma.projectMatrixCellEvidence.createManyAndReturn.mock.calls[0]?.[0])).toHaveLength(200);
    expect(getCreateManyRows(prisma.projectMatrixCellEvidence.createManyAndReturn.mock.calls[1]?.[0])).toHaveLength(5);
    expect(prisma.workflowTraceEvent.createManyAndReturn).toHaveBeenCalledTimes(6);
    expect(getCreateManyRows(prisma.workflowTraceEvent.createManyAndReturn.mock.calls[0]?.[0])).toHaveLength(200);
    expect(getCreateManyRows(prisma.workflowTraceEvent.createManyAndReturn.mock.calls[5]?.[0])).toHaveLength(25);
  });

  it("records failed generated project matrix cells in the workflow trace", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 0,
      missingEvidenceCount: 1,
      citationSupportRate: 0,
      averageConfidence: null,
      completedAt: new Date("2026-06-29T12:02:00.000Z")
    };
    const failedFinding = buildProjectMatrixSourceFinding({
      status: "NEEDS_REVIEW",
      executionStatus: "FAILED",
      riskLevel: "UNKNOWN",
      confidence: null,
      citationQuoteVerified: false,
      evidenceMissing: true,
      qualityIssues: ["CHECKLIST_ITEM_FAILED"],
      citations: []
    });
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            verifiedFindingCount: 0,
            missingEvidenceCount: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([failedFinding]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockMessagesCreate.mockResolvedValue(claudeText("not json"));

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(prisma.projectMatrixCell.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          executionStatus: "FAILED",
          citationQuoteVerified: false,
          evidenceMissing: true
        })
      ])
    }));
    expect(prisma.workflowTraceEvent.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          eventType: "MODEL_EVALUATION",
          status: "FAILED",
          sequence: 40
        }),
        expect.objectContaining({
          eventType: "CITATION_VERIFICATION",
          status: "FAILED",
          sequence: 50
        })
      ])
    }));
  });

  it("rejects project matrix evidence when a source citation points outside the project member document", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const failedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "FAILED",
      failureReason: "Project matrix cell evidence must cite a chunk from the project member document."
    };
    const crossDocumentFinding = buildProjectMatrixSourceFinding({
      citations: [
        {
          ...((buildProjectMatrixSourceFinding().citations as Record<string, unknown>[])[0]),
          documentId: "doc_outside_project"
        }
      ]
    });
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "FAILED",
            completedDocuments: 0,
            failedDocuments: 1,
            failureReason: "1 project checklist member document failed.",
            documents: [failedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(failedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([crossDocumentFinding]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "FAILED",
      failedDocuments: 1
    });

    expect(prisma.projectMatrixCell.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.projectMatrixCellEvidence.create).not.toHaveBeenCalled();
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "Project matrix cell evidence must cite a chunk from the project member document."
      })
    }));
  });

  it("rejects project matrix evidence when the cited chunk belongs to a document outside the project", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const failedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "FAILED",
      failureReason: "Project matrix cell evidence must cite a chunk from the project member document."
    };
    const outsideChunkFinding = buildProjectMatrixSourceFinding({
      citations: [
        {
          ...((buildProjectMatrixSourceFinding().citations as Record<string, unknown>[])[0]),
          chunkId: "chunk_outside_project",
          chunk: {
            documentId: "doc_outside_project"
          }
        }
      ]
    });
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "FAILED",
            completedDocuments: 0,
            failedDocuments: 1,
            failureReason: "1 project checklist member document failed.",
            documents: [failedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(failedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([outsideChunkFinding]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "FAILED",
      failedDocuments: 1
    });

    expect(prisma.projectMatrixCell.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.projectMatrixCellEvidence.create).not.toHaveBeenCalled();
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "Project matrix cell evidence must cite a chunk from the project member document."
      })
    }));
  });

  it("continues project matrix cell creation from the stored membership snapshot after project membership removal", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 1,
      missingEvidenceCount: 0,
      citationSupportRate: 1,
      averageConfidence: 0.94,
      completedAt: new Date("2026-06-29T12:02:00.000Z")
    };
    const checklistFindingFindMany = jest.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([buildProjectMatrixSourceFinding()]);
    const { prisma } = mockPrisma({
      projectDocument: {
        findFirst: jest.fn().mockResolvedValue(null)
      },
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: checklistFindingFindMany,
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "project_run_123",
      status: "COMPLETED",
      completedDocuments: 1
    });

    expect(prisma.projectDocument.findFirst).not.toHaveBeenCalled();
    expect(getOwnedDocumentMock).toHaveBeenCalledWith("doc_123", "user_123");
    expect(checklistFindingFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        runId: "run_123",
        documentId: "doc_123"
      })
    }));
    expect(prisma.projectMatrixCell.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          projectRunId: "project_run_123",
          projectRunDocumentId: "project_run_document_123",
          projectId: "project_123",
          projectDocumentId: "membership_123",
          documentId: "doc_123",
          sourceFindingId: "finding_123",
          questionId: "question_1"
        })
      ])
    }));
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          projectRunId: "project_run_123",
          projectRunDocumentId: "project_run_document_123",
          projectId: "project_123",
          projectDocumentId: "membership_123",
          documentId: "doc_123",
          chunkId: "chunk_1"
        })
      ])
    }));
  });

  it("does not fail a project checklist retry when matrix cell creation hits the unique key", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 1
    };
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([buildProjectMatrixSourceFinding()]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      },
      projectMatrixCell: {
        create: jest.fn().mockRejectedValue({ code: "P2002" }),
        createManyAndReturn: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([{
          id: "project_cell_123",
          projectRunId: "project_run_123",
          projectRunDocumentId: "project_run_document_123",
          documentId: "doc_123",
          sourceFindingId: "finding_123",
          questionId: "question_1",
          sourceFinding: buildProjectMatrixSourceFinding()
        }]),
        findFirst: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(prisma.projectMatrixCell.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.projectMatrixCell.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        documentId: "doc_123",
        questionId: {
          in: ["question_1"]
        }
      })
    }));
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          cellId: "project_cell_123",
          citationIndex: 1
        })
      ])
    }));
    expect(prisma.projectChecklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED"
      })
    }));
  });

  it("uses the persisted cell source finding when a retry resolves a duplicate matrix cell", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_retry"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 1
    };
    const baseCitation = ((buildProjectMatrixSourceFinding().citations as Record<string, unknown>[] | undefined) ?? [])[0] ?? {};
    const persistedCellFinding = buildProjectMatrixSourceFinding({
      id: "finding_original",
      answer: "Original matrix answer.",
      citations: [
        {
          ...baseCitation,
          id: "citation_original",
          chunkId: "chunk_original",
          quotedText: "Original persisted quote.",
          chunk: {
            documentId: "doc_123"
          }
        }
      ]
    });
    const retryFinding = buildProjectMatrixSourceFinding({
      id: "finding_retry",
      answer: "Retry matrix answer.",
      citations: [
        {
          ...baseCitation,
          id: "citation_retry",
          chunkId: "chunk_retry",
          quotedText: "Retry quote from a later document run.",
          chunk: {
            documentId: "doc_123"
          }
        }
      ]
    });
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([retryFinding]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_retry",
          runId: "run_retry",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      },
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({ id: "project_cell_123" }),
        createManyAndReturn: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([{
          id: "project_cell_123",
          questionId: "question_1",
          sourceFinding: persistedCellFinding
        }]),
        findFirst: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "Retry matrix answer.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The retry finding cites different source proof.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "Retry quote from a later document run."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          cellId: "project_cell_123",
          chunkId: "chunk_original",
          quotedText: "Original persisted quote."
        })
      ])
    }));
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          chunkId: "chunk_retry"
        })
      ])
    }));
    expect(prisma.workflowTraceEvent.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          projectMatrixCellId: "project_cell_123",
          sourceFindingId: "finding_original"
        })
      ])
    }));
  });

  it("does not fail a project checklist retry when an evidence citation index already exists for the cell", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 1
    };
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([buildProjectMatrixSourceFinding()]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      },
      projectMatrixCellEvidence: {
        create: jest.fn().mockRejectedValue({ code: "P2002" }),
        createManyAndReturn: jest.fn().mockResolvedValue([])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(prisma.projectMatrixCell.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.projectMatrixCellEvidence.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      skipDuplicates: true
    }));
    expect(prisma.workflowTraceEvent.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.arrayContaining([
        expect.objectContaining({
          eventType: "CITATION_VERIFICATION",
          metadata: expect.objectContaining({
            evidenceCreatedCount: 0,
            evidenceDuplicateCount: 1
          })
        })
      ])
    }));
    expect(prisma.projectChecklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED"
      })
    }));
  });

  it("refreshes duplicate workflow trace lifecycle events by dedupe key on retry", async () => {
    const projectRunDocument = (buildProjectRunRecord().documents as Record<string, unknown>[])[0];
    const runningProjectRunDocument = {
      ...projectRunDocument,
      documentRunId: "run_123"
    };
    const completedProjectRunDocument = {
      ...runningProjectRunDocument,
      status: "COMPLETED",
      completedQuestions: 1,
      verifiedFindingCount: 1
    };
    const { prisma } = mockPrisma({
      projectChecklistRun: {
        create: jest.fn().mockResolvedValue({ id: "project_run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn()
          .mockResolvedValueOnce({
            id: "project_run_123",
            projectId: "project_123",
            userId: "user_123",
            lockToken: "project_lock_123",
            template: {
              id: "template_123",
              key: "contract_review_standard",
              version: 1
            }
          })
          .mockResolvedValueOnce({ projectId: "project_123" })
          .mockResolvedValueOnce(buildProjectRunRecord({
            status: "COMPLETED",
            completedDocuments: 1,
            completedQuestions: 1,
            documents: [completedProjectRunDocument]
          })),
        findMany: jest.fn().mockResolvedValue([buildProjectRunRecord()])
      },
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([projectRunDocument]),
        findFirst: jest.fn()
          .mockResolvedValueOnce(runningProjectRunDocument)
          .mockResolvedValueOnce(completedProjectRunDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      checklistFinding: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([buildProjectMatrixSourceFinding()]),
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      },
      workflowTraceEvent: {
        createManyAndReturn: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({})
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runProjectChecklist({ runId: "project_run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(prisma.workflowTraceEvent.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.workflowTraceEvent.update).toHaveBeenCalledTimes(5);
    expect(prisma.workflowTraceEvent.update).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        dedupeKey: "project-matrix-cell:project_cell_123:30:RETRIEVAL"
      },
      data: expect.objectContaining({
        status: "COMPLETED",
        title: "Retrieved source evidence"
      })
    }));
  });

  it("blocks checklist start until every chunk has a persisted embedding", async () => {
    const { prisma } = mockPrisma();
    getDocumentEmbeddingIndexingProgressMock.mockResolvedValueOnce({
      totalChunkCount: 129,
      unembeddedChunkCount: 1,
      indexedChunkCount: 128
    });

    await expect(startDocumentChecklistRun({ documentId: "doc_123", userId: "user_123" })).rejects.toMatchObject({
      code: "CONFLICT"
    });

    expect(prisma.checklistRun.create).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
  });

  it("fails a claimed checklist run before retrieval when indexing is incomplete", async () => {
    const { prisma } = mockPrisma();
    getDocumentEmbeddingIndexingProgressMock.mockResolvedValueOnce({
      totalChunkCount: 129,
      unembeddedChunkCount: 1,
      indexedChunkCount: 128
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).rejects.toMatchObject({
      code: "CONFLICT"
    });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "Checklist runs are available after extraction and indexing complete."
      })
    }));
  });

  it("claims a persisted checklist run and stores verified citations", async () => {
    const { tx, prisma } = mockPrisma();
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123",
      findings: [
        {
          id: "finding_123",
          citationQuoteVerified: true
        }
      ]
    });

    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "run_123",
        userId: "user_123",
        status: "RUNNING"
      }),
      data: expect.objectContaining({
        lockedAt: expect.any(Date),
        lockExpiresAt: expect.any(Date),
        lockToken: expect.any(String)
      })
    }));
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FOUND",
        citationQuoteVerified: true,
        evidenceMissing: false,
        citations: {
          create: [
            expect.objectContaining({
              chunkId: "chunk_1",
              quotedText: "This Agreement shall be governed by New York law.",
              verified: true
            })
          ]
        }
      })
    }));
    expect(tx.checklistRun.updateMany).not.toHaveBeenCalled();
    expect(prisma.checklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        completedQuestions: expect.objectContaining({
          increment: expect.any(Number)
        })
      })
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        activeRunKey: null,
        lockedAt: null,
        lockExpiresAt: null,
        lockToken: null,
        verifiedFindingCount: 1,
        missingEvidenceCount: 0
      })
    }));
    const providerLatencyRows = (prisma.workflowPhaseTiming.upsert as jest.Mock).mock.calls
      .map((call) => call[0])
      .filter((call) => call?.create?.phaseName === "provider_latency");
    expect(providerLatencyRows.length).toBeGreaterThan(0);
    expect(providerLatencyRows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        update: expect.objectContaining({
          status: "COMPLETED",
          completedAt: expect.any(Date),
          failedAt: null,
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          inputCount: undefined,
          outputCount: undefined,
          estimatedCostUsd: undefined
        }),
        create: expect.objectContaining({
          phaseType: "CHECKLIST_RUN",
          phaseName: "provider_latency",
          status: "COMPLETED",
          completedAt: expect.any(Date),
          failedAt: null,
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          inputCount: undefined,
          outputCount: undefined,
          estimatedCostUsd: undefined
        })
      })
    ]));
    expect(JSON.stringify(providerLatencyRows)).not.toContain("This Agreement shall be governed by New York law.");
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_STARTED"
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_COMPLETED"
    }));
  });

  it("executes checklist questions with the default bounded concurrency", async () => {
    const questions = Array.from({ length: CHECKLIST_QUESTION_CONCURRENCY + 2 }, (_, index) => ({
      ...question,
      id: `question_${index + 1}`,
      key: `question_${index + 1}`,
      label: `Question ${index + 1}`,
      prompt: `Evaluate question ${index + 1}.`,
      position: index + 1
    }));
    const { tx, prisma } = mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: questions.length,
          completedQuestions: questions.length
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    let activeModelCount = 0;
    let maxActiveModelCount = 0;
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      activeModelCount += 1;
      maxActiveModelCount = Math.max(maxActiveModelCount, activeModelCount);
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
      activeModelCount -= 1;
      if (isCitationSupportBatchRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => ({
            questionId,
            supported: true,
            unsupportedReason: null
          }))
        });
      }

      if (isCitationSupportRequest(request)) {
        return supportedCitationJson();
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => ({
            questionId,
            answer: "New York law applies.",
            status: "FOUND",
            riskLevel: "NONE",
            confidence: 0.94,
            rationale: "The clause names New York.",
            citations: [
              {
                sourceIndex: 1,
                quotedText: "This Agreement shall be governed by New York law."
              }
            ]
          }))
        });
      }

      return claudeJson({
        answer: "New York law applies.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.94,
        rationale: "The clause names New York.",
        citations: [
          {
            sourceIndex: 1,
            quotedText: "This Agreement shall be governed by New York law."
          }
        ]
      });
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).toHaveBeenCalledTimes(2);
    const findingBatchRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isBatchFindingRequest);
    expect(findingBatchRequest).toBeDefined();
    expect(getBatchSourcePackSources(findingBatchRequest)).toHaveLength(1);
    expect(getBatchSourcePackSources(findingBatchRequest)[0]).toEqual(expect.objectContaining({
      chunkId: "chunk_1",
      pageNumber: 4,
      section: "Governing Law",
      position: 12
    }));
    expect(getBatchSourcePackQuestions(findingBatchRequest)).toEqual(questions.map((checklistQuestion) => expect.objectContaining({
      id: checklistQuestion.id,
      sourceIndexes: [1]
    })));
    expect(JSON.stringify(getBatchSourcePack(findingBatchRequest)).match(/This Agreement shall be governed by New York law\./g)).toHaveLength(1);
    expect(maxActiveModelCount).toBeLessThanOrEqual(CHECKLIST_QUESTION_CONCURRENCY);
    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(questions.length);
    expect(tx.checklistRun.updateMany).not.toHaveBeenCalled();
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledTimes(2);
  });

  it("sends provider-compatible structured-output schemas for Anthropic batch calls", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "assignment_restrictions",
        label: "Assignment Restrictions",
        prompt: "Identify assignment restrictions.",
        position: 2
      }
    ];
    mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: questions.length,
          completedQuestions: questions.length
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      if (isCitationSupportBatchRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => ({
            questionId,
            supported: true,
            unsupportedReason: null
          }))
        });
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => ({
            questionId,
            answer: "New York law applies.",
            status: "FOUND",
            riskLevel: "NONE",
            confidence: 0.94,
            rationale: "The clause names New York.",
            citations: [
              {
                sourceIndex: 1,
                quotedText: "This Agreement shall be governed by New York law."
              }
            ]
          }))
        });
      }

      return supportedCitationJson();
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    const findingBatchRequest = requests.find(isBatchFindingRequest);
    const citationSupportBatchRequest = requests.find(isCitationSupportBatchRequest);

    expect(findingBatchRequest).toBeDefined();
    expect(citationSupportBatchRequest).toBeDefined();
    expectProviderCompatibleStructuredOutputSchema(findingBatchRequest);
    expectProviderCompatibleStructuredOutputSchema(citationSupportBatchRequest);
  });

  it("uses full owned document context and maps later source citations to the correct chunk metadata", async () => {
    const fullContextChunks = [
      {
        id: "chunk_intro",
        documentId: "doc_123",
        content: "Introductory contract background.",
        pageNumber: 1,
        section: "Introduction",
        position: 1
      },
      {
        id: "chunk_law",
        documentId: "doc_123",
        content: "This Agreement shall be governed by New York law.",
        pageNumber: 4,
        section: "Governing Law",
        position: 12
      }
    ];
    const { tx, prisma } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(fullContextChunks)
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 2,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(prisma.documentChunk.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        documentId: "doc_123",
        document: {
          userId: "user_123"
        }
      },
      orderBy: [
        { position: "asc" },
        { id: "asc" }
      ]
    }));
    const findingBatchRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isBatchFindingRequest);
    expect(getBatchSourcePackSources(findingBatchRequest)).toEqual([
      expect.objectContaining({
        chunkId: "chunk_intro",
        pageNumber: 1,
        section: "Introduction",
        position: 1
      }),
      expect.objectContaining({
        chunkId: "chunk_law",
        pageNumber: 4,
        section: "Governing Law",
        position: 12
      })
    ]);
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        citationQuoteVerified: true,
        citations: {
          create: [
            expect.objectContaining({
              chunkId: "chunk_law",
              pageNumber: 4,
              section: "Governing Law",
              chunkPosition: 12,
              relevanceScore: 1
            })
          ]
        }
      })
    }));
    expect(prisma.workflowPhaseTiming.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        phaseName: "context_selection",
        inputCount: 2,
        outputCount: 2,
        retrievedChunkCount: 2,
        questionCount: 1
      }),
      update: expect.objectContaining({
        inputCount: 2,
        outputCount: 2,
        retrievedChunkCount: 2,
        questionCount: 1
      })
    }));
  });

  it("shares one ordered owned-document source set across full-context batch questions", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "cross_default",
        label: "Cross-Default",
        prompt: "Identify cross-default terms.",
        position: 2
      }
    ];
    const fullContextChunks = [
      {
        id: "chunk_intro",
        documentId: "doc_123",
        content: "Introductory contract background.",
        pageNumber: 1,
        section: "Introduction",
        position: 1
      },
      {
        id: "chunk_law",
        documentId: "doc_123",
        content: "This Agreement shall be governed by New York law.",
        pageNumber: 4,
        section: "Governing Law",
        position: 12
      }
    ];
    mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(fullContextChunks)
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: 2,
          completedQuestions: 2,
          verifiedFindingCount: 2
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "The document includes New York governing law.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 2,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    const findingBatchRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isBatchFindingRequest);
    expect(findingBatchRequest).toBeDefined();
    expect(getBatchSourcePackSources(findingBatchRequest)).toEqual([
      expect.objectContaining({
        sourceIndex: 1,
        chunkId: "chunk_intro",
        position: 1
      }),
      expect.objectContaining({
        sourceIndex: 2,
        chunkId: "chunk_law",
        position: 12
      })
    ]);
    expect(getBatchSourcePackQuestions(findingBatchRequest)).toEqual(questions.map((checklistQuestion) => expect.objectContaining({
      id: checklistQuestion.id,
      sourceIndexes: [1, 2]
    })));
    expect(JSON.stringify(getBatchSourcePack(findingBatchRequest)).match(/This Agreement shall be governed by New York law\./g)).toHaveLength(1);
  });

  it("persists missing evidence when the owned ordered chunk set is empty", async () => {
    const { tx } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue([])
      }
    } as Partial<PrismaMocks["prisma"]>);

    await runDocumentChecklist({ runId: "run_123", userId: "user_123" });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        evidenceMissing: true,
        qualityIssues: ["NO_RETRIEVED_CHUNKS"],
        citations: {
          create: []
        }
      })
    }));
  });

  it("keeps automated checklist batch prompts compact when retrieval has a strong match", async () => {
    const chunks = Array.from({ length: 6 }, (_, index) => ({
      id: `chunk_${index + 1}`,
      documentId: "doc_123",
      content: index === 0
        ? "This Agreement shall be governed by New York law."
        : `Additional governing law background paragraph ${index + 1}.`,
      pageNumber: index + 1,
      section: `Section ${index + 1}`,
      position: index + 1,
      similarity: index === 0 ? 0.93 : 0.7 - (index * 0.01)
    }));
    mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      }
    } as Partial<PrismaMocks["prisma"]>);
    findRelevantDocumentChunksForQueriesMock.mockResolvedValue([chunks]);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    expect(findRelevantDocumentChunksForQueriesMock).toHaveBeenCalledWith(expect.objectContaining({
      queries: [
        expect.objectContaining({
          limit: 6,
          query: buildChecklistQuestionQuery(question)
        })
      ]
    }));

    const findingBatchRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isBatchFindingRequest);
    expect(findingBatchRequest).toBeDefined();
    expect(findingBatchRequest).toEqual(expect.objectContaining({
      max_tokens: 800
    }));

    const questions = getBatchSourcePackQuestions(findingBatchRequest);
    const sources = getBatchSourcePackSources(findingBatchRequest);
    expect(questions[0]).toEqual({
      id: "question_1",
      label: "Governing Law",
      prompt: "Identify governing law.",
      riskGuidance: "Flag missing or unclear governing law.",
      sourceIndexes: [1, 2]
    });

    expect(sources).toHaveLength(2);
    expect(sources[0]).toEqual(expect.objectContaining({
      sourceIndex: 1,
      chunkId: "chunk_1",
      position: 1,
      content: "This Agreement shall be governed by New York law."
    }));
    expect(JSON.stringify(getBatchSourcePack(findingBatchRequest))).not.toContain("Additional governing law background paragraph 3.");
  });

  it("keeps full batch context when retrieval does not have a strong top match", async () => {
    const chunks = Array.from({ length: 6 }, (_, index) => ({
      id: `chunk_${index + 1}`,
      documentId: "doc_123",
      content: index === 5
        ? "Late-ranked evidence says this Agreement shall be governed by New York law."
        : `Moderate retrieval context paragraph ${index + 1}.`,
      pageNumber: index + 1,
      section: `Section ${index + 1}`,
      position: index + 1,
      similarity: 0.82 - (index * 0.01)
    }));
    mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      }
    } as Partial<PrismaMocks["prisma"]>);
    findRelevantDocumentChunksForQueriesMock.mockResolvedValue([chunks]);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.9,
      rationale: null,
      citations: [
        {
          sourceIndex: 6,
          quotedText: "this Agreement shall be governed by New York law"
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const findingBatchRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isBatchFindingRequest);
    expect(findingBatchRequest).toBeDefined();

    const questions = getBatchSourcePackQuestions(findingBatchRequest);
    const sources = getBatchSourcePackSources(findingBatchRequest);
    expect(questions[0]).toEqual(expect.objectContaining({
      id: "question_1",
      sourceIndexes: [1, 2, 3, 4, 5, 6]
    }));
    expect(sources).toHaveLength(6);
    expect(sources[5]).toEqual(expect.objectContaining({
      sourceIndex: 6,
      content: "Late-ranked evidence says this Agreement shall be governed by New York law."
    }));
  });

  it("runs the phase 1 contract fixture through the checklist service and persists cited findings", async () => {
    const fixture = parseChecklistFixture(phase1ContractChecklistFixture);
    const fixtureQuestions = buildFixtureQuestions(fixture.expectedFindings);
    const finalRun = buildRunRecord({
      totalQuestions: fixtureQuestions.length,
      completedQuestions: fixtureQuestions.length,
      verifiedFindingCount: fixtureQuestions.length,
      missingEvidenceCount: 0,
      citationSupportRate: 1,
      averageConfidence: 0.92,
      findings: fixture.candidateOutput.findings.map((finding, index) => ({
        ...(buildRunRecord().findings as Record<string, unknown>[])[0],
        id: `fixture_finding_${index + 1}`,
        status: finding.status,
        riskLevel: finding.riskLevel,
        answer: finding.answer,
        rationale: `Fixture rationale for ${finding.questionKey}.`,
        confidence: 0.92,
        citationQuoteVerified: true,
        evidenceMissing: false,
        qualityIssues: [],
        question: fixtureQuestions[index],
        citations: finding.citations.map((citation, citationIndex) => ({
          id: `fixture_citation_${index + 1}_${citationIndex + 1}`,
          chunkId: `fixture_chunk_${index + 1}`,
          citationIndex: citationIndex + 1,
          quotedText: citation.quotedText,
          pageNumber: index + 1,
          section: fixtureQuestions[index]?.label ?? null,
          chunkPosition: index + 1,
          relevanceScore: 0.95,
          verified: true
        }))
      }))
    });
    const { tx, prisma } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      },
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(fixtureQuestions)
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(finalRun)
      }
    } as Partial<PrismaMocks["prisma"]>);
    getOwnedDocumentMock.mockResolvedValue(buildDocument({
      rawText: fixture.documentText,
      documentType: fixture.documentType
    }));

    findRelevantDocumentChunksForQueriesMock.mockImplementation(async (input) => {
      return input.queries.map((query) => {
        const questionIndex = fixtureQuestions.findIndex((fixtureQuestion) => query.query === buildChecklistQuestionQuery(fixtureQuestion));
        const expected = questionIndex >= 0 ? fixture.expectedFindings[questionIndex] : undefined;
        if (!expected) {
          return [];
        }

        return [
          {
            id: `fixture_chunk_${questionIndex + 1}`,
            documentId: "doc_123",
            content: findFixtureSentence(fixture.documentText, expected.requiredCitationQuote),
            pageNumber: questionIndex + 1,
            section: fixtureQuestions[questionIndex]?.label ?? null,
            position: questionIndex + 1,
            similarity: 0.95
          }
        ];
      });
    });
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      if (isCitationSupportRequest(request)) {
        return supportedCitationJson();
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => {
            const matchedQuestion = fixtureQuestions.find((fixtureQuestion) => fixtureQuestion.id === questionId);
            const finding = fixture.candidateOutput.findings.find((candidate) => candidate.questionKey === matchedQuestion?.key);

            if (!matchedQuestion || !finding) {
              return {
                questionId,
                answer: "Checklist evaluation could not match the question.",
                status: "NEEDS_REVIEW",
                riskLevel: "UNKNOWN",
                confidence: null,
                rationale: "The batch fixture did not include a matching expected finding.",
                citations: []
              };
            }

            return {
              questionId,
              answer: finding.answer,
              status: finding.status,
              riskLevel: finding.riskLevel,
              confidence: 0.92,
              rationale: `Fixture rationale for ${finding.questionKey}.`,
              citations: finding.citations.map((citation) => ({
                sourceIndex: getBatchQuestionSourceIndexes(request, questionId)[0] ?? 1,
                quotedText: citation.quotedText
              }))
            };
          })
        });
      }

      const promptText = getClaudeRequestText(request);
      const matchedQuestion = fixtureQuestions.find((fixtureQuestion) => promptText.includes(fixtureQuestion.prompt));
      const finding = fixture.candidateOutput.findings.find((candidate) => candidate.questionKey === matchedQuestion?.key);
      if (!finding) {
        return claudeText("not json");
      }

      return claudeJson({
        answer: finding.answer,
        status: finding.status,
        riskLevel: finding.riskLevel,
        confidence: 0.92,
        rationale: `Fixture rationale for ${finding.questionKey}.`,
        citations: finding.citations.map((citation) => ({
          sourceIndex: 1,
          quotedText: citation.quotedText
        }))
      });
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      completedQuestions: fixtureQuestions.length,
      verifiedFindingCount: fixtureQuestions.length,
      missingEvidenceCount: 0,
      findings: expect.arrayContaining(
        fixture.expectedFindings.map((expected) => expect.objectContaining({
          questionKey: expected.questionKey,
          citationQuoteVerified: true,
          evidenceMissing: false
        }))
      )
    });

    fixture.expectedFindings.forEach((expected, index) => {
      const candidate = fixture.candidateOutput.findings.find((finding) => finding.questionKey === expected.questionKey);
      expect(candidate).toBeDefined();
      expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          documentId: "doc_123",
          questionId: fixtureQuestions[index]?.id,
          status: expected.status,
          riskLevel: expected.riskLevel,
          answer: candidate?.answer,
          citationQuoteVerified: true,
          evidenceMissing: false,
          citations: {
            create: [
              expect.objectContaining({
                documentId: "doc_123",
                chunkId: `fixture_chunk_${index + 1}`,
                quotedText: candidate?.citations[0]?.quotedText,
                pageNumber: index + 1,
                chunkPosition: index + 1,
                relevanceScore: 0.95,
                verified: true
              })
            ]
          }
        })
      }));
    });
    expect(prisma.checklistRun.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        completedQuestions: fixtureQuestions.length,
        verifiedFindingCount: fixtureQuestions.length,
        missingEvidenceCount: 0,
        citationSupportRate: 1,
        averageConfidence: 0.92
      })
    }));
  });

  it("allows the checklist to run from indexed chunks when metadata classifies the document as a report", async () => {
    const { prisma } = mockPrisma();
    getOwnedDocumentMock.mockResolvedValue(buildDocument({ documentType: "REPORT" }));
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "run_123",
        userId: "user_123",
        status: "RUNNING"
      })
    }));
  });

  it("rejects non-owned documents before creating a run", async () => {
    const { prisma } = mockPrisma();
    getOwnedDocumentMock.mockRejectedValue(new AppError("You do not have access to this resource.", "FORBIDDEN", 403));

    await expect(startDocumentChecklistRun({ documentId: "doc_123", userId: "wrong_user" })).rejects.toMatchObject({
      code: "FORBIDDEN"
    });
    expect(prisma.checklistRun.create).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalled();
  });

  it("re-checks document ownership before executing a claimed run", async () => {
    const { prisma } = mockPrisma();
    getOwnedDocumentMock.mockRejectedValue(new AppError("You do not have access to this resource.", "FORBIDDEN", 403));

    await expect(runDocumentChecklist({ runId: "run_123", userId: "wrong_user" })).rejects.toMatchObject({
      code: "FORBIDDEN"
    });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "You do not have access to this resource."
      })
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_FAILED"
    }));
  });

  it("marks unverified model citations as missing evidence instead of trusted", async () => {
    const { tx, prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          verifiedFindingCount: 0,
          missingEvidenceCount: 1,
          citationSupportRate: 0,
          findings: [
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              status: "NEEDS_REVIEW",
              executionStatus: "COMPLETED",
              citationQuoteVerified: false,
              evidenceMissing: true,
              qualityIssues: ["MISSING_VERIFIED_CITATION"],
              citations: []
            }
          ]
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      const finding = {
        answer: "New York law applies.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.94,
        rationale: "The clause names New York.",
        citations: [
          {
            sourceIndex: 1,
            quotedText: "a quote that is not in the chunk"
          }
        ]
      };

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: [
            {
              questionId: "question_1",
              ...finding
            }
          ]
        });
      }

      return claudeJson(finding);
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      missingEvidenceCount: 1
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        citationQuoteVerified: false,
        evidenceMissing: true,
        qualityIssues: ["MISSING_VERIFIED_CITATION"],
        modelJson: expect.objectContaining({
          citationSupportMode: "failed"
        }),
        citations: {
          create: []
        }
      })
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        verifiedFindingCount: 0,
        missingEvidenceCount: 1
      })
    }));
  });

  it("persists deterministic verified findings without running model citation support", async () => {
    const { tx } = mockPrisma();
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    expect(requests.find(isCitationSupportBatchRequest)).toBeUndefined();
    expect(requests.find(isCitationSupportRequest)).toBeUndefined();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FOUND",
        riskLevel: "NONE",
        citationQuoteVerified: true,
        evidenceMissing: false,
        modelJson: expect.objectContaining({
          citationSupportMode: "deterministic_verified",
          citationSupport: {
            mode: "deterministic_verified",
            supported: true,
            unsupportedReason: null
          }
        })
      })
    }));
  });

  it("uses deterministic citation support for exact medium-risk at-risk findings", async () => {
    const { tx } = mockPrisma();
    mockFindingWithSupportedCitations({
      answer: "This Agreement shall be governed by New York law.",
      status: "AT_RISK",
      riskLevel: "MEDIUM",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    expect(requests.find(isCitationSupportBatchRequest)).toBeUndefined();
    expect(requests.find(isCitationSupportRequest)).toBeUndefined();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "AT_RISK",
        riskLevel: "MEDIUM",
        citationQuoteVerified: true,
        evidenceMissing: false,
        modelJson: expect.objectContaining({
          citationSupportMode: "deterministic_verified"
        })
      })
    }));
  });

  it("persists full supporting paragraph citations without clamping verified evidence", async () => {
    const fullParagraph = [
      "THIS LETTER AGREEMENT SHALL BE INTERPRETED AND ENFORCED IN CONFORMITY WITH THE LAW OF THE STATE OF TEXAS,",
      "WITHOUT REGARD TO ANY CONFLICTS OF LAW PROVISION THEREOF THAT WOULD RESULT IN THE APPLICATION OF THE LAWS OF ANY OTHER JURISDICTION.",
      "VENUE OF ANY LEGAL ACTION ARISING FROM OR RELATING TO THIS LETTER AGREEMENT SHALL BE IN MIDLAND COUNTY, TEXAS.",
      "FOR THE AVOIDANCE OF DOUBT, THE PROVISIONS OF SECTION 11 OF THE EMPLOYMENT AGREEMENT SHALL APPLY TO THIS LETTER AGREEMENT IN ALL RESPECTS."
    ].join(" ");
    const { tx } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...chunk,
            content: fullParagraph
          }
        ])
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "Texas law applies and Section 11 of the Employment Agreement applies to this Letter Agreement.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 1,
          quotedText: fullParagraph
        }
      ]
    });

    expect(fullParagraph.length).toBeGreaterThan(320);

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    expect(requests.find(isCitationSupportBatchRequest)).toBeUndefined();
    expect(requests.find(isCitationSupportRequest)).toBeUndefined();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        citationQuoteVerified: true,
        evidenceMissing: false,
        citations: {
          create: [
            expect.objectContaining({
              quotedText: fullParagraph,
              verified: true
            })
          ]
        }
      })
    }));
  });

  it("runs model citation support for high-risk findings even when the quote is exact", async () => {
    const { tx } = mockPrisma();
    mockFindingWithSupportedCitations({
      answer: "The change of control threshold is high-risk.",
      status: "AT_RISK",
      riskLevel: "HIGH",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    expect(requests.find(isCitationSupportBatchRequest)).toBeDefined();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "AT_RISK",
        riskLevel: "HIGH",
        citationQuoteVerified: true,
        modelJson: expect.objectContaining({
          citationSupportMode: "model_verified",
          citationSupport: {
            mode: "model_verified",
            supported: true,
            unsupportedReason: null
          }
        })
      })
    }));
  });

  it("runs model citation support when the answer has claims beyond the quote even without rationale", async () => {
    const { tx } = mockPrisma();
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      const finding = {
        answer: "New York law applies and the contract contains no termination rights.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.94,
        rationale: null,
        citations: [
          {
            sourceIndex: 1,
            quotedText: "This Agreement shall be governed by New York law."
          }
        ]
      };

      if (isCitationSupportBatchRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => ({
            questionId,
            supported: false,
            unsupportedReason: "The cited governing-law clause does not support the termination-rights conclusion."
          }))
        });
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: [
            {
              questionId: "question_1",
              ...finding
            }
          ]
        });
      }

      return claudeJson(finding);
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    expect(requests.find(isCitationSupportBatchRequest)).toBeDefined();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        riskLevel: "UNKNOWN",
        citationQuoteVerified: false,
        evidenceMissing: true,
        qualityIssues: ["UNSUPPORTED_BY_CITATIONS"],
        modelJson: expect.objectContaining({
          citationSupportMode: "failed"
        })
      })
    }));
  });

  it("strict citation support mode preserves model audit behavior for deterministic-safe findings", async () => {
    const { tx } = mockPrisma();
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: null,
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({
      runId: "run_123",
      userId: "user_123",
      strictCitationSupportModel: true
    })).resolves.toMatchObject({
      id: "run_123"
    });

    const requests = mockMessagesCreate.mock.calls.map(([request]) => request);
    expect(requests.find(isCitationSupportBatchRequest)).toBeDefined();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        citationQuoteVerified: true,
        evidenceMissing: false,
        modelJson: expect.objectContaining({
          citationSupportMode: "model_verified"
        })
      })
    }));
  });

  it("marks semantically unsupported findings as review-only even when quotes are exact", async () => {
    const { tx, prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          verifiedFindingCount: 0,
          missingEvidenceCount: 1,
          citationSupportRate: 0,
          findings: [
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              status: "NEEDS_REVIEW",
              riskLevel: "UNKNOWN",
              confidence: null,
              modelJson: {
                finding: {
                  confidence: 0.94
                }
              },
              citationQuoteVerified: false,
              evidenceMissing: true,
              qualityIssues: ["UNSUPPORTED_BY_CITATIONS"]
            }
          ]
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      const finding = {
        answer: "New York law applies and the contract contains no termination rights.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.94,
        rationale: "The clause names New York and does not mention termination.",
        citations: [
          {
            sourceIndex: 1,
            quotedText: "This Agreement shall be governed by New York law."
          }
        ]
      };

      if (isCitationSupportRequest(request)) {
        return unsupportedCitationJson("The cited governing-law clause does not support the termination-rights conclusion.");
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: [
            {
              questionId: "question_1",
              ...finding
            }
          ]
        });
      }

      return claudeJson(finding);
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      missingEvidenceCount: 1,
      verifiedFindingCount: 0,
      findings: [
        expect.objectContaining({
          confidence: 0.94
        })
      ]
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        riskLevel: "UNKNOWN",
        confidence: 0.94,
        citationQuoteVerified: false,
        evidenceMissing: true,
        qualityIssues: ["UNSUPPORTED_BY_CITATIONS"],
        modelJson: expect.objectContaining({
          citationSupportMode: "failed",
          finding: expect.objectContaining({
            answer: "New York law applies and the contract contains no termination rights."
          }),
          citationSupport: expect.objectContaining({
            mode: "failed",
            supported: false,
            unsupportedReason: "The cited governing-law clause does not support the termination-rights conclusion."
          })
        }),
        citations: {
          create: [
            expect.objectContaining({
              chunkId: "chunk_1",
              quotedText: "This Agreement shall be governed by New York law.",
              verified: true
            })
          ]
        }
      })
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        verifiedFindingCount: 0,
        missingEvidenceCount: 1,
        citationSupportRate: 0
      })
    }));
  });

  it("persists a missing evidence finding when retrieval returns no chunks", async () => {
    const { tx } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      }
    } as Partial<PrismaMocks["prisma"]>);
    findRelevantDocumentChunksForQueriesMock.mockResolvedValue([[]]);

    await runDocumentChecklist({ runId: "run_123", userId: "user_123" });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).toHaveBeenCalledTimes(1);
    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        evidenceMissing: true,
        qualityIssues: ["NO_RETRIEVED_CHUNKS"],
        citations: {
          create: []
        }
      })
    }));
  });

  it("persists an item-level review finding when Claude returns malformed checklist JSON", async () => {
    const { tx, prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          verifiedFindingCount: 0,
          missingEvidenceCount: 1,
          citationSupportRate: 0,
          findings: [
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              status: "NEEDS_REVIEW",
              riskLevel: "UNKNOWN",
              executionStatus: "FAILED",
              answer: "Checklist evaluation failed before a validated, reviewer-verifiable finding could be produced.",
              rationale: "The model response for this checklist question could not be validated. Retry the checklist or review this item manually.",
              confidence: null,
              citationQuoteVerified: false,
              evidenceMissing: true,
              qualityIssues: ["CHECKLIST_ITEM_FAILED"],
              citations: []
            }
          ]
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockMessagesCreate.mockResolvedValue(claudeText("not json"));

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED",
      missingEvidenceCount: 1
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        executionStatus: "FAILED",
        riskLevel: "UNKNOWN",
        modelJson: expect.objectContaining({
          failure: expect.objectContaining({
            stage: "checklist_finding",
            reason: "JSON_PARSE_FAILED"
          })
        }),
        citationQuoteVerified: false,
        evidenceMissing: true,
        qualityIssues: ["CHECKLIST_ITEM_FAILED"],
        citations: {
          create: []
        }
      })
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        verifiedFindingCount: 0,
        missingEvidenceCount: 1
      })
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_COMPLETED"
    }));
    expect(prisma.checklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
    const itemFindingRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isItemFindingRequest);
    expect(itemFindingRequest).toBeDefined();
    expectProviderCompatibleStructuredOutputSchema(itemFindingRequest);
  });

  it("persists an item-level failure when the model provider request fails", async () => {
    const { tx, prisma } = mockPrisma();
    mockMessagesCreate.mockRejectedValue(new AppError("Model provider unavailable. Please retry.", "PROCESSING_FAILED", 502));

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "NEEDS_REVIEW",
        executionStatus: "FAILED",
        riskLevel: "UNKNOWN",
        citationQuoteVerified: false,
        evidenceMissing: true,
        qualityIssues: ["CHECKLIST_ITEM_FAILED"],
        citations: {
          create: []
        }
      })
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED",
        verifiedFindingCount: 0,
        missingEvidenceCount: 1
      })
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_COMPLETED"
    }));
    const providerLatencyRows = (prisma.workflowPhaseTiming.upsert as jest.Mock).mock.calls
      .map((call) => call[0])
      .filter((call) => call?.create?.phaseName === "provider_latency");
    expect(providerLatencyRows.length).toBeGreaterThan(0);
    expect(providerLatencyRows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        update: expect.objectContaining({
          status: "FAILED",
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          errorClass: "ModelProviderRequest",
          errorCode: "PROVIDER_STATUS_502"
        }),
        create: expect.objectContaining({
          phaseType: "CHECKLIST_RUN",
          phaseName: "provider_latency",
          status: "FAILED",
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          errorClass: "ModelProviderRequest",
          errorCode: "PROVIDER_STATUS_502"
        })
      })
    ]));
    expect(JSON.stringify(providerLatencyRows)).not.toContain("Model provider unavailable");
    expect(prisma.checklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
  });

  it("does not fan out item-level fallback calls when Anthropic returns provider backpressure", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "assignment",
        label: "Assignment",
        position: 2
      },
      {
        ...question,
        id: "question_3",
        key: "termination",
        label: "Termination",
        position: 3
      }
    ];
    const { tx, prisma } = mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      }
    });
    mockMessagesCreate.mockRejectedValue(new ModelProviderBackpressureError({
      provider: "anthropic",
      operation: "checklist_finding_batch",
      model: "claude-sonnet-4-6",
      providerStatus: 429,
      retryAfterMs: 1_000,
      retryCount: 3
    }));

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).rejects.toMatchObject({
      message: "Model provider is rate-limited. Please retry document processing.",
      code: "PROCESSING_FAILED",
      status: 503
    } satisfies Partial<AppError>);
    expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
    expect(tx.checklistFinding.create).not.toHaveBeenCalled();
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        lockedAt: null,
        lockExpiresAt: null,
        lockToken: null
      }
    }));
    expect(prisma.checklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "COMPLETED"
      })
    }));
    expect(prisma.checklistRun.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
  });

  it("keeps successful checklist findings when one item evaluation fails", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "cross_default",
        label: "Cross-Default",
        prompt: "Identify cross-default terms.",
        position: 2
      }
    ];
    const { tx } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      },
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: 2,
          completedQuestions: 2,
          verifiedFindingCount: 1,
          missingEvidenceCount: 1,
          citationSupportRate: 0.5,
          findings: [
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              status: "NEEDS_REVIEW",
              riskLevel: "UNKNOWN",
              executionStatus: "FAILED",
              citationQuoteVerified: false,
              evidenceMissing: true,
              qualityIssues: ["CHECKLIST_ITEM_FAILED"],
              citations: []
            },
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              id: "finding_2",
              question: questions[1]
            }
          ]
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      if (isCitationSupportRequest(request)) {
        return supportedCitationJson();
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: [
            {
              questionId: "question_2",
              answer: "New York law applies.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.94,
              rationale: "The clause names New York.",
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            }
          ]
        });
      }

      const promptText = getClaudeRequestText(request);
      if (promptText.includes("Identify governing law.")) {
        return claudeText("not json");
      }

      return claudeJson({
        answer: "New York law applies.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.94,
        rationale: "The clause names New York.",
        citations: [
          {
            sourceIndex: 1,
            quotedText: "This Agreement shall be governed by New York law."
          }
        ]
      });
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED",
      verifiedFindingCount: 1,
      missingEvidenceCount: 1
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(2);
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_1",
        status: "NEEDS_REVIEW",
        executionStatus: "FAILED",
        qualityIssues: ["CHECKLIST_ITEM_FAILED"]
      })
    }));
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_2",
        status: "FOUND",
        executionStatus: "COMPLETED",
        citationQuoteVerified: true
      })
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_COMPLETED"
    }));
  });

  it("rejects unknown, missing, and duplicate batch question ids without dropping valid sibling results", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "cross_default",
        label: "Cross-Default",
        prompt: "Identify cross-default terms.",
        position: 2
      },
      {
        ...question,
        id: "question_3",
        key: "assignment_restrictions",
        label: "Assignment Restrictions",
        prompt: "Identify assignment restrictions.",
        position: 3
      }
    ];
    const { tx } = mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: 3,
          completedQuestions: 3,
          verifiedFindingCount: 3,
          findings: [
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              question: questions[0],
              answer: "Fallback governing-law answer."
            },
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              id: "finding_2",
              question: questions[1],
              answer: "Batch cross-default answer."
            },
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              id: "finding_3",
              question: questions[2],
              answer: "Fallback governing-law answer."
            }
          ]
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);

    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      if (isCitationSupportRequest(request)) {
        return supportedCitationJson();
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: [
            {
              questionId: "question_1",
              answer: "Duplicate batch answer that must not persist.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.8,
              rationale: "The clause names New York.",
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            },
            {
              questionId: "question_1",
              answer: "Second duplicate batch answer that must not persist.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.8,
              rationale: "The clause names New York.",
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            },
            {
              questionId: "unknown_question",
              answer: "Unknown question answer that must be ignored.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.8,
              rationale: "The clause names New York.",
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            },
            {
              answer: "Unkeyed batch answer that must not persist.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.8,
              rationale: "This result is invalid because it has no question id.",
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            },
            {
              questionId: "question_2",
              answer: "Batch cross-default answer.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.94,
              rationale: "The clause names New York.",
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            }
          ]
        });
      }

      return claudeJson({
        answer: "Fallback governing-law answer.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.91,
        rationale: "The fallback item evaluator validated this question.",
        citations: [
          {
            sourceIndex: 1,
            quotedText: "This Agreement shall be governed by New York law."
          }
        ]
      });
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(3);
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_1",
        answer: "Fallback governing-law answer."
      })
    }));
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_2",
        answer: "Batch cross-default answer."
      })
    }));
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_3",
        answer: "Fallback governing-law answer."
      })
    }));
    expect(tx.checklistFinding.create).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "unknown_question"
      })
    }));
    expect(tx.checklistFinding.create).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        answer: "Unkeyed batch answer that must not persist."
      })
    }));
  });

  it("falls back when a batch result cites a shared source not assigned to that question", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "cross_default",
        label: "Cross-Default",
        prompt: "Identify cross-default terms.",
        position: 2
      }
    ];
    const { tx } = mockPrisma({
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: 2,
          completedQuestions: 2,
          verifiedFindingCount: 2,
          findings: [
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              question: questions[0],
              answer: "Batch governing-law answer."
            },
            {
              ...(buildRunRecord().findings as Record<string, unknown>[])[0],
              id: "finding_2",
              question: questions[1],
              answer: "Fallback cross-default answer."
            }
          ]
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    findRelevantDocumentChunksForQueriesMock.mockImplementation(async (input) =>
      input.queries.map((query) => query.query === buildChecklistQuestionQuery(questions[0])
        ? [
            {
              ...chunk,
              id: "chunk_governing_law",
              content: "This Agreement shall be governed by New York law."
            }
          ]
        : [
            {
              ...chunk,
              id: "chunk_cross_default",
              content: "Cross-default applies after acceleration of covered debt."
            }
          ])
    );
    mockMessagesCreate.mockImplementation(async (request: unknown) => {
      if (isCitationSupportBatchRequest(request)) {
        return claudeJson({
          results: getBatchQuestionIds(request).map((questionId) => ({
            questionId,
            supported: true,
            unsupportedReason: null
          }))
        });
      }

      if (isCitationSupportRequest(request)) {
        return supportedCitationJson();
      }

      if (isBatchFindingRequest(request)) {
        return claudeJson({
          results: [
            {
              questionId: "question_1",
              answer: "Batch governing-law answer.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.94,
              rationale: null,
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            },
            {
              questionId: "question_2",
              answer: "This must not persist because it cites question 1's source.",
              status: "FOUND",
              riskLevel: "NONE",
              confidence: 0.9,
              rationale: null,
              citations: [
                {
                  sourceIndex: 1,
                  quotedText: "This Agreement shall be governed by New York law."
                }
              ]
            }
          ]
        });
      }

      return claudeJson({
        answer: "Fallback cross-default answer.",
        status: "FOUND",
        riskLevel: "NONE",
        confidence: 0.91,
        rationale: null,
        citations: [
          {
            sourceIndex: 1,
            quotedText: "Cross-default applies after acceleration of covered debt."
          }
        ]
      });
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    const findingBatchRequest = mockMessagesCreate.mock.calls
      .map(([request]) => request)
      .find(isBatchFindingRequest);
    expect(getBatchSourcePackQuestions(findingBatchRequest)).toEqual([
      expect.objectContaining({
        id: "question_1",
        sourceIndexes: [1]
      }),
      expect.objectContaining({
        id: "question_2",
        sourceIndexes: [2]
      })
    ]);
    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(2);
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_1",
        answer: "Batch governing-law answer."
      })
    }));
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_2",
        answer: "Fallback cross-default answer.",
        citations: {
          create: [
            expect.objectContaining({
              chunkId: "chunk_cross_default"
            })
          ]
        }
      })
    }));
  });

  it("skips already persisted checklist findings on retry", async () => {
    const questions = [
      question,
      {
        ...question,
        id: "question_2",
        key: "cross_default",
        label: "Cross-Default",
        prompt: "Identify cross-default terms.",
        position: 2
      }
    ];
    const checklistFindingFindMany = jest.fn()
      .mockResolvedValueOnce([{ questionId: "question_1" }])
      .mockResolvedValueOnce([{ citationQuoteVerified: true, evidenceMissing: false, confidence: 0.94 }])
      .mockResolvedValueOnce([
        { citationQuoteVerified: true, evidenceMissing: false, confidence: 0.94 },
        { citationQuoteVerified: true, evidenceMissing: false, confidence: 0.9 }
      ]);
    const { tx, prisma } = mockPrisma({
      documentChunk: {
        findMany: jest.fn().mockResolvedValue(buildOversizedOwnedDocumentChunks())
      },
      checklistQuestion: {
        findMany: jest.fn().mockResolvedValue(questions)
      },
      checklistFinding: {
        findMany: checklistFindingFindMany,
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      },
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({
          totalQuestions: 2,
          completedQuestions: 2,
          verifiedFindingCount: 2
        }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.9,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).toHaveBeenCalledTimes(1);
    expect(findRelevantDocumentChunksForQueriesMock).toHaveBeenCalledWith(expect.objectContaining({
      queries: [
        expect.objectContaining({
          query: buildChecklistQuestionQuery(questions[1])
        })
      ]
    }));
    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(1);
    expect(tx.checklistFinding.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        questionId: "question_2"
      })
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        completedQuestions: 1,
        verifiedFindingCount: 1,
        missingEvidenceCount: 0
      })
    }));
  });

  it("does not create duplicate findings when a retry hits the finding unique key", async () => {
    const checklistFindingFindMany = jest.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ citationQuoteVerified: true, evidenceMissing: false, confidence: 0.94 }]);
    const { tx } = mockPrisma({
      checklistFinding: {
        findMany: checklistFindingFindMany,
        findFirst: jest.fn().mockResolvedValue({
          id: "finding_123",
          runId: "run_123",
          documentId: "doc_123",
          questionId: "question_123"
        }),
        update: jest.fn().mockResolvedValue((buildRunRecord().findings as Record<string, unknown>[])[0])
      }
    } as Partial<PrismaMocks["prisma"]>);
    tx.checklistFinding.create.mockRejectedValue({ code: "P2002" });
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      status: "COMPLETED"
    });

    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(1);
    expect(tx.checklistRun.updateMany).not.toHaveBeenCalled();
  });

  it("does not re-run item evaluation when batch finding persistence fails", async () => {
    const { tx, prisma } = mockPrisma();
    tx.checklistFinding.create.mockRejectedValueOnce(new Error("database unavailable"));
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).rejects.toThrow("database unavailable");

    expect(mockMessagesCreate).toHaveBeenCalledTimes(2);
    expect(tx.checklistFinding.create).toHaveBeenCalledTimes(1);
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "FAILED"
      })
    }));
  });

  it("throws a retryable conflict instead of succeeding when another worker owns the active lock", async () => {
    const { prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue({ status: "RUNNING" })
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).rejects.toMatchObject({
      code: "CONFLICT"
    });
    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_COMPLETED"
    }));
    expect(prisma.checklistRun.updateMany).toHaveBeenCalledTimes(1);
  });

  it("returns a terminal run for duplicate worker events after completion", async () => {
    mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn()
          .mockResolvedValueOnce({ status: "COMPLETED" })
          .mockResolvedValueOnce(buildRunRecord({ status: "COMPLETED" }))
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).resolves.toMatchObject({
      id: "run_123",
      status: "COMPLETED"
    });
    expect(findRelevantDocumentChunksMock).not.toHaveBeenCalled();
    expect(findRelevantDocumentChunksForQueriesMock).not.toHaveBeenCalled();
    expect(mockMessagesCreate).not.toHaveBeenCalled();
  });

  it("does not complete a run when the worker lost its lock before final completion", async () => {
    const { prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn()
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 0 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({ lockToken: "lock_123" }))
      }
    } as Partial<PrismaMocks["prisma"]>);
    mockFindingWithSupportedCitations({
      answer: "New York law applies.",
      status: "FOUND",
      riskLevel: "NONE",
      confidence: 0.94,
      rationale: "The clause names New York.",
      citations: [
        {
          sourceIndex: 1,
          quotedText: "This Agreement shall be governed by New York law."
        }
      ]
    });

    await expect(runDocumentChecklist({ runId: "run_123", userId: "user_123" })).rejects.toMatchObject({
      code: "CONFLICT"
    });
    expect(prisma.checklistRun.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "run_123",
        lockToken: "lock_123",
        status: "RUNNING"
      }),
      data: expect.objectContaining({
        status: "COMPLETED"
      })
    }));
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_COMPLETED"
    }));
  });

  it("marks a newly created unqueued run failed and audits the queue failure", async () => {
    const { prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({ status: "RUNNING" }))
      }
    } as Partial<PrismaMocks["prisma"]>);

    await failUnqueuedChecklistRun({
      runId: "run_123",
      userId: "user_123",
      reason: "Checklist run could not be queued. Please try again."
    });

    expect(prisma.checklistRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "run_123",
        userId: "user_123",
        status: "RUNNING",
        lockedAt: null,
        lockExpiresAt: null,
        lockToken: null
      }),
      data: expect.objectContaining({
        status: "FAILED",
        activeRunKey: null,
        failureReason: "Checklist run could not be queued. Please try again."
      })
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_FAILED",
      metadata: expect.objectContaining({
        phase: "queue"
      })
    }));
  });

  it("does not fail an unqueued run if a worker has already claimed it", async () => {
    const { prisma } = mockPrisma({
      checklistRun: {
        create: jest.fn().mockResolvedValue({ id: "run_123" }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildRunRecord({ status: "RUNNING" }))
      }
    } as Partial<PrismaMocks["prisma"]>);

    await failUnqueuedChecklistRun({
      runId: "run_123",
      userId: "user_123",
      reason: "Checklist run could not be queued. Please try again."
    });

    expect(prisma.checklistRun.updateMany).toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      action: "CHECKLIST_RUN_FAILED"
    }));
  });

  it.each([
    { reviewerStatus: "APPROVED", auditAction: "CHECKLIST_FINDING_APPROVED" },
    { reviewerStatus: "REJECTED", auditAction: "CHECKLIST_FINDING_REJECTED" },
    { reviewerStatus: "NEEDS_REVIEW", auditAction: "CHECKLIST_FINDING_NEEDS_REVIEW" }
  ] as const)("updates reviewer status $reviewerStatus through an owner-scoped finding lookup", async ({ reviewerStatus, auditAction }) => {
    const { prisma } = mockPrisma();

    await expect(
      updateChecklistFindingReview({
        documentId: "doc_123",
        findingId: "finding_123",
        userId: "user_123",
        reviewerStatus,
        reviewerNote: " Need counsel review. "
      })
    ).resolves.toMatchObject({
      id: "finding_123"
    });

    expect(prisma.checklistFinding.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: "finding_123",
        documentId: "doc_123",
        document: {
          userId: "user_123"
        }
      }
    }));
    expect(prisma.checklistFinding.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        reviewerStatus,
        reviewerNote: "Need counsel review.",
        reviewedBy: "user_123",
        reviewedAt: expect.any(Date)
      })
    }));
    expect(recordAuditEventMock).toHaveBeenCalledWith(expect.objectContaining({
      action: auditAction,
      metadata: expect.objectContaining({
        reviewerStatus
      })
    }));
  });

  it.each([
    { reviewerStatus: "APPROVED", auditAction: "CHECKLIST_FINDING_APPROVED" },
    { reviewerStatus: "REJECTED", auditAction: "CHECKLIST_FINDING_REJECTED" },
    { reviewerStatus: "NEEDS_REVIEW", auditAction: "CHECKLIST_FINDING_NEEDS_REVIEW" }
  ] as const)("updates project matrix cell reviewer status $reviewerStatus through an owner-scoped lookup", async ({ reviewerStatus, auditAction }) => {
    const { prisma } = mockPrisma();
    prisma.projectMatrixCell.findFirst
      .mockResolvedValueOnce(buildProjectMatrixCellRecord())
      .mockResolvedValueOnce(buildProjectMatrixCellRecord({
        reviewerStatus,
        reviewerNote: "Needs project review.",
        reviewedBy: "user_123",
        reviewedAt: new Date("2026-06-29T12:10:00.000Z")
      }));

    await expect(
      updateProjectMatrixCellReview({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_123",
        reviewerStatus,
        reviewerNote: " Needs project review. "
      })
    ).resolves.toMatchObject({
      id: "project_cell_123",
      reviewerStatus
    });

    expect(prisma.projectMatrixCell.findFirst).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: {
        id: "project_cell_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        projectId: "project_123",
        projectDocumentId: "membership_123",
        documentId: "doc_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        document: {
          userId: "user_123",
          archivedAt: null
        },
        projectRun: {
          id: "project_run_123",
          userId: "user_123",
          projectId: "project_123",
          project: {
            userId: "user_123",
            archivedAt: null
          }
        },
        projectRunDocument: {
          id: "project_run_document_123",
          userId: "user_123",
          projectId: "project_123",
          documentId: "doc_123",
          projectDocumentId: "membership_123",
          document: {
            userId: "user_123",
            archivedAt: null
          }
        },
        sourceFinding: {
          documentId: "doc_123",
          document: {
            userId: "user_123",
            archivedAt: null
          },
          run: {
            userId: "user_123",
            documentId: "doc_123",
            document: {
              userId: "user_123",
              archivedAt: null
            }
          }
        }
      }
    }));
    expect(prisma.projectMatrixCell.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: "project_cell_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        projectId: "project_123",
        projectDocumentId: "membership_123",
        documentId: "doc_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        document: {
          userId: "user_123",
          archivedAt: null
        },
        projectRun: {
          id: "project_run_123",
          userId: "user_123",
          projectId: "project_123",
          project: {
            userId: "user_123",
            archivedAt: null
          }
        },
        projectRunDocument: {
          id: "project_run_document_123",
          userId: "user_123",
          projectId: "project_123",
          documentId: "doc_123",
          projectDocumentId: "membership_123",
          document: {
            userId: "user_123",
            archivedAt: null
          }
        },
        sourceFinding: {
          documentId: "doc_123",
          document: {
            userId: "user_123",
            archivedAt: null
          },
          run: {
            userId: "user_123",
            documentId: "doc_123",
            document: {
              userId: "user_123",
              archivedAt: null
            }
          }
        }
      },
      data: expect.objectContaining({
        reviewerStatus,
        reviewerNote: "Needs project review.",
        reviewedBy: "user_123",
        reviewedAt: expect.any(Date)
      })
    }));
    expect(prisma.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user_123",
        documentId: "doc_123",
        action: auditAction,
        metadata: expect.objectContaining({
          projectId: "project_123",
          projectRunId: "project_run_123",
          cellId: "project_cell_123",
          reviewerStatus
        })
      })
    });
    expect(prisma.workflowTraceEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: "project_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        projectDocumentId: "membership_123",
        documentId: "doc_123",
        sourceFindingId: "finding_123",
        projectMatrixCellId: "project_cell_123",
        questionId: "question_1",
        eventType: "REVIEWER_DECISION",
        status: "COMPLETED",
        sequence: 60,
        metadata: {
          reviewerStatus,
          hasReviewerNote: true
        }
      })
    });
  });

  it("denies project matrix cell reviewer updates when the owner-scoped lookup misses", async () => {
    const { prisma } = mockPrisma({
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(
      updateProjectMatrixCellReview({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_456",
        reviewerStatus: "APPROVED"
      })
    ).rejects.toMatchObject({
      code: "NOT_FOUND"
    });

    expect(prisma.projectMatrixCell.updateMany).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({
        cellId: "project_cell_123"
      })
    }));
  });

  it("denies project matrix cell reviewer updates when the scoped write no longer matches", async () => {
    const { prisma } = mockPrisma({
      projectMatrixCell: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord()),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue(buildProjectMatrixCellRecord())
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(
      updateProjectMatrixCellReview({
        projectId: "project_123",
        cellId: "project_cell_123",
        userId: "user_123",
        reviewerStatus: "APPROVED"
      })
    ).rejects.toMatchObject({
      code: "NOT_FOUND"
    });

    expect(prisma.projectMatrixCell.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_cell_123",
        projectId: "project_123"
      })
    }));
    expect(prisma.projectMatrixCell.update).not.toHaveBeenCalled();
    expect(recordAuditEventMock).not.toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({
        cellId: "project_cell_123"
      })
    }));
  });

  it("reenqueues stale active project checklist documents through the document worker queue", async () => {
    const staleDocument = {
      ...buildProjectRunDocumentRecord({
        id: "project_run_document_stale",
        status: "RUNNING_CHECKLIST",
        updatedAt: new Date("2026-06-29T11:00:00.000Z")
      }),
      projectRun: {
        status: "RUNNING"
      }
    };
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);
    const { prisma } = mockPrisma({
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([staleDocument]),
        findFirst: jest.fn().mockResolvedValue(staleDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(recoverProjectChecklistRunDocuments({
      now: new Date("2026-06-29T12:00:00.000Z"),
      enqueueDocumentRun
    })).resolves.toEqual({
      scanned: 1,
      enqueued: 1,
      failed: 0,
      deferred: 0
    });

    expect(prisma.projectChecklistRunDocument.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: {
          in: ["STARTING_CHECKLIST", "RUNNING_CHECKLIST", "CHECKLIST_COMPLETED", "MATRIX_PERSISTING"]
        },
        updatedAt: {
          lt: new Date("2026-06-29T11:30:00.000Z")
        }
      }),
      take: 10
    }));
    expect(enqueueDocumentRun).toHaveBeenCalledWith({
      projectId: "project_123",
      runId: "project_run_123",
      projectRunDocumentId: "project_run_document_stale",
      documentId: "doc_123",
      userId: "user_123"
    });
    expect(prisma.projectChecklistRunDocument.updateMany).not.toHaveBeenCalled();
  });

  it("fails stale active project checklist documents whose parent run is already terminal", async () => {
    const staleDocument = {
      ...buildProjectRunDocumentRecord({
        id: "project_run_document_terminal",
        status: "MATRIX_PERSISTING",
        updatedAt: new Date("2026-06-29T11:00:00.000Z")
      }),
      projectRun: {
        status: "FAILED"
      }
    };
    const enqueueDocumentRun = jest.fn().mockResolvedValue(undefined);
    const { prisma } = mockPrisma({
      projectChecklistRunDocument: {
        findMany: jest.fn().mockResolvedValue([staleDocument]),
        findFirst: jest.fn().mockResolvedValue(staleDocument),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      }
    } as Partial<PrismaMocks["prisma"]>);

    await expect(recoverProjectChecklistRunDocuments({
      now: new Date("2026-06-29T12:00:00.000Z"),
      enqueueDocumentRun
    })).resolves.toEqual({
      scanned: 1,
      enqueued: 0,
      failed: 1,
      deferred: 0
    });

    expect(enqueueDocumentRun).not.toHaveBeenCalled();
    expect(prisma.projectChecklistRunDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "project_run_document_terminal",
        userId: "user_123",
        projectRunId: "project_run_123",
        status: {
          in: ["STARTING_CHECKLIST", "RUNNING_CHECKLIST", "CHECKLIST_COMPLETED", "MATRIX_PERSISTING"]
        }
      }),
      data: expect.objectContaining({
        status: "FAILED",
        failureReason: "Project checklist run ended before the document worker completed.",
        failedAt: new Date("2026-06-29T12:00:00.000Z")
      })
    }));
  });
});
