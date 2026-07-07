import { AppError } from "@/lib/api-error";
import { DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS } from "@/lib/services/processing/document-processing-queue-outbox-policy";
import {
  getDocumentChecklistRunTimingSummary,
  getDocumentProcessingRunTimingSummary,
  getProjectChecklistRunTimingSummary,
  getQueueBacklogSummary
} from "@/lib/services/processing/run-timing-service";
import type { WorkflowPhaseTiming } from "@prisma/client";

type RunTimingClient = NonNullable<Parameters<typeof getDocumentChecklistRunTimingSummary>[0]["client"]>;

function buildClient(overrides: Partial<RunTimingClient> = {}): RunTimingClient {
  return {
    document: {
      findFirst: jest.fn()
    },
    checklistRun: {
      findFirst: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn()
    },
    projectChecklistRun: {
      findFirst: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn()
    },
    projectChecklistRunDocument: {
      count: jest.fn(),
      aggregate: jest.fn()
    },
    workflowPhaseTiming: {
      findMany: jest.fn()
    },
    documentProcessingQueueOutbox: {
      aggregate: jest.fn(),
      count: jest.fn()
    },
    ...overrides
  };
}

function buildTiming(overrides: Partial<WorkflowPhaseTiming> = {}): WorkflowPhaseTiming {
  return {
    id: "timing_123",
    userId: "user_123",
    documentId: "doc_123",
    processingRunId: null,
    checklistRunId: "run_123",
    projectId: null,
    projectRunId: null,
    projectRunDocumentId: null,
    projectDocumentId: null,
    questionId: null,
    projectMatrixCellId: null,
    phaseType: "CHECKLIST_RUN",
    phaseName: "api_enqueue",
    status: "COMPLETED",
    startedAt: new Date("2026-07-02T10:00:00.000Z"),
    completedAt: new Date("2026-07-02T10:00:01.500Z"),
    failedAt: null,
    durationMs: 1500,
    inputCount: null,
    outputCount: null,
    cacheCreationInputTokens: null,
    cacheReadInputTokens: null,
    estimatedCostUsd: null,
    retrievedChunkCount: null,
    citationCount: null,
    findingCount: null,
    documentCount: null,
    questionCount: 4,
    provider: null,
    model: null,
    errorClass: null,
    errorCode: null,
    dedupeKey: "checklist-phase:run_123:no-project-run:no-project-run-document:no-project-document:no-matrix-cell:run:api_enqueue",
    createdAt: new Date("2026-07-02T10:00:00.000Z"),
    updatedAt: new Date("2026-07-02T10:00:01.500Z"),
    ...overrides
  };
}

describe("run timing service", () => {
  it("returns an owned document processing run timing waterfall", async () => {
    const client = buildClient();
    const documentFindFirstMock = client.document.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    documentFindFirstMock.mockResolvedValue({
      id: "doc_123",
      status: "PROCESSING",
      processingRunId: "run_123",
      createdAt: new Date("2026-07-02T09:59:00.000Z"),
      updatedAt: new Date("2026-07-02T10:00:03.000Z"),
      uploadCompletedAt: new Date("2026-07-02T10:00:01.000Z"),
      processingStages: [
        {
          stage: "QUEUED",
          status: "COMPLETED",
          startedAt: new Date("2026-07-02T10:00:00.000Z"),
          completedAt: new Date("2026-07-02T10:00:01.000Z"),
          failedAt: null,
          createdAt: new Date("2026-07-02T10:00:00.000Z"),
          updatedAt: new Date("2026-07-02T10:00:01.000Z")
        }
      ]
    });
    timingFindManyMock.mockResolvedValue([
      buildTiming({
        id: "timing_upload",
        checklistRunId: null,
        processingRunId: "run_123",
        phaseType: "DOCUMENT_PROCESSING",
        phaseName: "UPLOAD:storage_upload",
        startedAt: new Date("2026-07-02T09:59:59.000Z"),
        completedAt: new Date("2026-07-02T10:00:00.000Z"),
        durationMs: 1000,
        documentCount: 1
      }),
      buildTiming({
        id: "timing_queue",
        checklistRunId: null,
        processingRunId: "run_123",
        phaseType: "DOCUMENT_PROCESSING",
        phaseName: "QUEUED",
        startedAt: new Date("2026-07-02T10:00:00.000Z"),
        completedAt: new Date("2026-07-02T10:00:01.000Z"),
        durationMs: 1000,
        documentCount: 1
      })
    ]);

    await expect(getDocumentProcessingRunTimingSummary({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      now: new Date("2026-07-02T10:00:05.000Z"),
      client
    })).resolves.toMatchObject({
      documentId: "doc_123",
      processingRunId: "run_123",
      currentProcessingRun: true,
      runId: "run_123",
      status: "PROCESSING",
      startedAt: "2026-07-02T09:59:59.000Z",
      completedAt: null,
      failedAt: null,
      runElapsedMs: 6000,
      recordedDurationMs: 2000,
      phaseCount: 2,
      waterfall: [
        {
          id: "timing_upload",
          phaseName: "UPLOAD:storage_upload",
          documentCount: 1
        },
        {
          id: "timing_queue",
          phaseName: "QUEUED"
        }
      ]
    });

    expect(documentFindFirstMock).toHaveBeenCalledWith({
      where: {
        id: "doc_123",
        userId: "user_123",
        archivedAt: null
      },
      select: expect.objectContaining({
        processingRunId: true,
        processingStages: expect.objectContaining({
          where: {
            processingRunId: "run_123"
          }
        })
      })
    });
    expect(timingFindManyMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        documentId: "doc_123",
        processingRunId: "run_123",
        phaseType: "DOCUMENT_PROCESSING"
      },
      select: expect.objectContaining({
        id: true,
        phaseType: true
      }),
      orderBy: [
        { startedAt: "asc" },
        { id: "asc" }
      ]
    });
  });

  it("does not query processing timings when the document is not owned by the user", async () => {
    const client = buildClient();
    const documentFindFirstMock = client.document.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    documentFindFirstMock.mockResolvedValue(null);

    await expect(getDocumentProcessingRunTimingSummary({
      userId: "user_123",
      documentId: "doc_other",
      processingRunId: "run_123",
      client
    })).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404
    } satisfies Partial<AppError>);

    expect(timingFindManyMock).not.toHaveBeenCalled();
  });

  it("returns an owned document checklist run timing waterfall", async () => {
    const client = buildClient();
    const checklistRunFindFirstMock = client.checklistRun.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    checklistRunFindFirstMock.mockResolvedValue({
      id: "run_123",
      status: "COMPLETED",
      startedAt: new Date("2026-07-02T10:00:00.000Z"),
      completedAt: new Date("2026-07-02T10:00:03.000Z"),
      failedAt: null
    });
    timingFindManyMock.mockResolvedValue([
      buildTiming(),
      buildTiming({
        id: "timing_456",
        phaseType: "CHECKLIST_QUESTION",
        phaseName: "question_execution",
        durationMs: 900,
        questionId: "question_123",
        retrievedChunkCount: 6,
        citationCount: 2,
        findingCount: 1,
        provider: "anthropic",
        model: "claude-test"
      })
    ]);

    await expect(getDocumentChecklistRunTimingSummary({
      userId: "user_123",
      documentId: "doc_123",
      runId: "run_123",
      client
    })).resolves.toMatchObject({
      documentId: "doc_123",
      runId: "run_123",
      status: "COMPLETED",
      runElapsedMs: 3000,
      recordedDurationMs: 2400,
      phaseCount: 2,
      completedPhaseCount: 2,
      failedPhaseCount: 0,
      waterfall: [
        {
          id: "timing_123",
          phaseName: "api_enqueue",
          durationMs: 1500,
          questionCount: 4
        },
        {
          id: "timing_456",
          phaseType: "CHECKLIST_QUESTION",
          retrievedChunkCount: 6,
          citationCount: 2,
          findingCount: 1,
          provider: "anthropic",
          model: "claude-test"
        }
      ]
    });

    expect(checklistRunFindFirstMock).toHaveBeenCalledWith({
      where: {
        id: "run_123",
        documentId: "doc_123",
        userId: "user_123",
        document: {
          userId: "user_123",
          archivedAt: null
        }
      },
      select: {
        id: true,
        status: true,
        startedAt: true,
        completedAt: true,
        failedAt: true
      }
    });
    expect(timingFindManyMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        documentId: "doc_123",
        checklistRunId: "run_123"
      },
      select: expect.objectContaining({
        id: true,
        phaseName: true,
        errorCode: true
      }),
      orderBy: [
        { startedAt: "asc" },
        { id: "asc" }
      ]
    });
  });

  it("does not query timings when a document run is not owned by the user", async () => {
    const client = buildClient();
    const checklistRunFindFirstMock = client.checklistRun.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    checklistRunFindFirstMock.mockResolvedValue(null);

    await expect(getDocumentChecklistRunTimingSummary({
      userId: "user_123",
      documentId: "doc_other",
      runId: "run_other",
      client
    })).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404
    } satisfies Partial<AppError>);

    expect(timingFindManyMock).not.toHaveBeenCalled();
  });

  it("returns a controlled error for malformed timing scope ids", async () => {
    const client = buildClient();
    const checklistRunFindFirstMock = client.checklistRun.findFirst as jest.Mock;

    await expect(getDocumentChecklistRunTimingSummary({
      userId: "user_123",
      documentId: "doc_123",
      runId: " ",
      client
    })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      status: 400
    } satisfies Partial<AppError>);

    expect(checklistRunFindFirstMock).not.toHaveBeenCalled();
  });

  it("returns a valid empty timing state for an owned project run", async () => {
    const client = buildClient();
    const projectRunFindFirstMock = client.projectChecklistRun.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    projectRunFindFirstMock.mockResolvedValue({
      id: "project_run_123",
      status: "RUNNING",
      totalDocuments: 2,
      completedDocuments: 0,
      failedDocuments: 0,
      startedAt: new Date("2026-07-02T10:00:00.000Z"),
      completedAt: null,
      failedAt: null
    });
    timingFindManyMock.mockResolvedValue([]);

    await expect(getProjectChecklistRunTimingSummary({
      userId: "user_123",
      projectId: "project_123",
      runId: "project_run_123",
      now: new Date("2026-07-02T10:00:05.000Z"),
      client
    })).resolves.toEqual({
      projectId: "project_123",
      totalDocuments: 2,
      completedDocuments: 0,
      failedDocuments: 0,
      runId: "project_run_123",
      status: "RUNNING",
      startedAt: "2026-07-02T10:00:00.000Z",
      completedAt: null,
      failedAt: null,
      runElapsedMs: 5000,
      recordedDurationMs: 0,
      phaseCount: 0,
      runningPhaseCount: 0,
      completedPhaseCount: 0,
      failedPhaseCount: 0,
      waterfall: []
    });
  });

  it("falls back to base timing fields when model usage telemetry fields are not in the active Prisma client", async () => {
    const client = buildClient();
    const projectRunFindFirstMock = client.projectChecklistRun.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    projectRunFindFirstMock.mockResolvedValue({
      id: "project_run_123",
      status: "COMPLETED",
      totalDocuments: 1,
      completedDocuments: 1,
      failedDocuments: 0,
      startedAt: new Date("2026-07-02T10:00:00.000Z"),
      completedAt: new Date("2026-07-02T10:00:03.000Z"),
      failedAt: null
    });
    timingFindManyMock
      .mockRejectedValueOnce({
        name: "PrismaClientValidationError",
        message: "Unknown field `cacheCreationInputTokens` for select statement on model `WorkflowPhaseTiming`."
      })
      .mockResolvedValueOnce([
        buildTiming({
          phaseName: "model_document_checklist_batch",
          durationMs: 2400,
          cacheCreationInputTokens: undefined,
          cacheReadInputTokens: undefined,
          estimatedCostUsd: undefined
        } as Partial<WorkflowPhaseTiming>)
      ]);

    await expect(getProjectChecklistRunTimingSummary({
      userId: "user_123",
      projectId: "project_123",
      runId: "project_run_123",
      client
    })).resolves.toMatchObject({
      projectId: "project_123",
      runId: "project_run_123",
      recordedDurationMs: 2400,
      waterfall: [
        {
          phaseName: "model_document_checklist_batch",
          cacheCreationInputTokens: null,
          cacheReadInputTokens: null,
          estimatedCostUsd: null
        }
      ]
    });

    expect(timingFindManyMock).toHaveBeenCalledTimes(2);
    expect(timingFindManyMock.mock.calls[0]?.[0].select).toEqual(expect.objectContaining({
      cacheCreationInputTokens: true,
      cacheReadInputTokens: true,
      estimatedCostUsd: true
    }));
    expect(timingFindManyMock.mock.calls[1]?.[0].select).not.toHaveProperty("cacheCreationInputTokens");
    expect(timingFindManyMock.mock.calls[1]?.[0].select).not.toHaveProperty("cacheReadInputTokens");
    expect(timingFindManyMock.mock.calls[1]?.[0].select).not.toHaveProperty("estimatedCostUsd");
  });

  it("does not query timings when a project run is not owned by the user", async () => {
    const client = buildClient();
    const projectRunFindFirstMock = client.projectChecklistRun.findFirst as jest.Mock;
    const timingFindManyMock = client.workflowPhaseTiming.findMany as jest.Mock;
    projectRunFindFirstMock.mockResolvedValue(null);

    await expect(getProjectChecklistRunTimingSummary({
      userId: "user_123",
      projectId: "project_other",
      runId: "project_run_other",
      client
    })).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404
    } satisfies Partial<AppError>);

    expect(timingFindManyMock).not.toHaveBeenCalled();
  });

  it("returns a typed current-user queue backlog summary", async () => {
    const client = buildClient();
    const aggregateMock = client.documentProcessingQueueOutbox.aggregate as jest.Mock;
    const countMock = client.documentProcessingQueueOutbox.count as jest.Mock;
    const checklistRunCountMock = client.checklistRun.count as jest.Mock;
    const checklistRunAggregateMock = client.checklistRun.aggregate as jest.Mock;
    const projectChecklistRunCountMock = client.projectChecklistRun.count as jest.Mock;
    const projectChecklistRunAggregateMock = client.projectChecklistRun.aggregate as jest.Mock;
    const projectChecklistRunDocumentCountMock = client.projectChecklistRunDocument.count as jest.Mock;
    const projectChecklistRunDocumentAggregateMock = client.projectChecklistRunDocument.aggregate as jest.Mock;
    const now = new Date("2026-07-02T10:10:00.000Z");

    aggregateMock
      .mockResolvedValueOnce({ _count: { _all: 3 }, _min: { createdAt: new Date("2026-07-02T10:00:00.000Z") } })
      .mockResolvedValueOnce({ _count: { _all: 2 }, _min: { createdAt: new Date("2026-07-02T10:02:00.000Z") } })
      .mockResolvedValueOnce({ _count: { _all: 1 }, _min: { createdAt: new Date("2026-07-02T10:04:00.000Z") } })
      .mockResolvedValueOnce({ _min: { createdAt: new Date("2026-07-02T10:00:00.000Z") } });
    countMock
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    checklistRunCountMock
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(3);
    checklistRunAggregateMock.mockResolvedValueOnce({
      _min: {
        createdAt: new Date("2026-07-02T09:55:00.000Z")
      }
    });
    projectChecklistRunCountMock
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    projectChecklistRunAggregateMock.mockResolvedValueOnce({
      _min: {
        createdAt: new Date("2026-07-02T09:50:00.000Z")
      }
    });
    projectChecklistRunDocumentCountMock
      .mockResolvedValueOnce(6)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    projectChecklistRunDocumentAggregateMock.mockResolvedValueOnce({
      _min: {
        createdAt: new Date("2026-07-02T09:45:00.000Z")
      }
    });

    await expect(getQueueBacklogSummary({
      userId: "user_123",
      now,
      client
    })).resolves.toMatchObject({
      generatedAt: "2026-07-02T10:10:00.000Z",
      scope: "current-user",
      provider: "inngest",
      documentProcessingOutbox: {
        totalBacklogCount: 6,
        pendingCount: 3,
        claimableCount: 2,
        runningCount: 2,
        failedCount: 1,
        deferredCount: 1,
        oldestQueuedAt: "2026-07-02T10:00:00.000Z",
        oldestQueuedAgeMs: 600000,
        buckets: [
          {
            status: "PENDING",
            count: 3,
            oldestAgeMs: 600000
          },
          {
            status: "PROCESSING",
            count: 2
          },
          {
            status: "FAILED",
            count: 1
          }
        ]
      },
      documentChecklistRuns: {
        totalBacklogCount: 10,
        queuedCount: 4,
        runningCount: 2,
        staleCount: 1,
        claimableCount: 5,
        failedCount: 3,
        oldestQueuedAt: "2026-07-02T09:55:00.000Z",
        oldestQueuedAgeMs: 900000
      },
      projectChecklistRuns: {
        totalBacklogCount: 5,
        queuedCount: 1,
        runningCount: 1,
        staleCount: 2,
        claimableCount: 3,
        failedCount: 1,
        oldestQueuedAt: "2026-07-02T09:50:00.000Z",
        oldestQueuedAgeMs: 1200000
      },
      projectChecklistRunDocuments: {
        totalBacklogCount: 9,
        queuedCount: 6,
        runningCount: 2,
        staleCount: 0,
        claimableCount: 6,
        failedCount: 1,
        oldestQueuedAt: "2026-07-02T09:45:00.000Z",
        oldestQueuedAgeMs: 1500000
      }
    });

    expect(countMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        attempts: { lt: DOCUMENT_PROCESSING_QUEUE_OUTBOX_MAX_ATTEMPTS },
        OR: [
          {
            status: "PENDING",
            OR: [
              { nextAttemptAt: null },
              { nextAttemptAt: { lte: now } }
            ]
          },
          { status: "PROCESSING", lockedAt: null },
          { status: "PROCESSING", lockedAt: { lt: new Date("2026-07-02T10:05:00.000Z") } }
        ]
      }
    });
    expect(countMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        status: "PENDING",
        nextAttemptAt: { gt: now }
      }
    });
    expect(aggregateMock).toHaveBeenLastCalledWith({
      where: {
        userId: "user_123",
        status: "PENDING"
      },
      _min: {
        createdAt: true
      }
    });
    expect(checklistRunCountMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        status: "RUNNING",
        document: {
          userId: "user_123",
          archivedAt: null
        },
        lockExpiresAt: null
      }
    });
    expect(checklistRunCountMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        status: "RUNNING",
        document: {
          userId: "user_123",
          archivedAt: null
        },
        lockExpiresAt: { lt: now }
      }
    });
    expect(projectChecklistRunCountMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        status: "RUNNING",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        lockExpiresAt: { gt: now }
      }
    });
    expect(projectChecklistRunDocumentCountMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        project: {
          userId: "user_123",
          archivedAt: null
        },
        status: "QUEUED"
      }
    });
  });
});
