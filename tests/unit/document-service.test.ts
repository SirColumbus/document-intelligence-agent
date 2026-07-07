import { Buffer } from "buffer";
import { AppError } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import {
  assertDocumentCanStartProcessing,
  archiveOwnedDocument,
  assertDocumentOwnership,
  buildDocumentProcessingState,
  canStartProcessing,
  claimFailedUploadDocumentForRetry,
  claimDocumentForProcessing,
  completeDocumentProcessingStage,
  deleteOwnedDocument,
  DOCUMENT_TEXT_SAVE_TRANSACTION_OPTIONS,
  failDocumentProcessingStage,
  findDocumentByUploadRequestId,
  getDocumentDashboardSummary,
  getDashboardDocumentOverview,
  getOwnedChecklistFindingCitations,
  getOwnedDocument,
  getOwnedLatestChecklistRunSummary,
  getOwnedLatestChecklistRunWorkspace,
  getOwnedDocumentWorkspaceShell,
  getOwnedDocumentWorkspaceSummary,
  listOwnedChecklistRunFindings,
  isRetryableStaleProcessingDocument,
  initializeDocumentProcessingStages,
  listDocumentTableSummariesForUser,
  listRecoverableDocumentProcessingRuns,
  listDocumentSummariesForUser,
  listProjectDocumentSummariesForUser,
  markDocumentExtracted,
  markProcessingRunFailed,
  recordDocumentProcessingQueued,
  saveDocumentMetadataExtraction,
  saveDocumentProcessingDocumentType,
  saveDocumentProcessingExtraction,
  saveDocumentProcessingText,
  STALE_PROCESSING_RUN_MS,
  touchProcessingRun,
  updateOwnedDocument
} from "@/lib/services/document-service";
import type {
  DocumentProcessingStageStatus,
  DocumentProcessingStageType,
  DocumentStatus,
  Prisma
} from "@prisma/client";

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;

function encodeDocumentListCursorForTest(id: string, createdAt: Date): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      createdAt: createdAt.toISOString(),
      id
    }),
    "utf8"
  ).toString("base64url");
}

type SummaryRecord = {
  id: string;
  fileName: string;
  displayName: string;
  description: string | null;
  projectMemberships: {
    project: {
      id: string;
      name: string;
    };
  }[];
  documentType: "CONTRACT" | "INVOICE" | "REPORT" | "FINANCIAL_STATEMENT" | "UNKNOWN";
  status: DocumentStatus;
  sizeBytes: number;
  createdAt: Date;
  updatedAt: Date;
  failureReason: string | null;
  processingRunId: string | null;
  processingStages: {
    processingRunId: string;
    stage: DocumentProcessingStageType;
    status: DocumentProcessingStageStatus;
    metrics: Prisma.JsonValue | null;
    failureReason: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    failedAt: Date | null;
    heartbeatAt: Date | null;
    updatedAt: Date;
  }[];
  _count: {
    artifacts: number;
    chunks: number;
    citations: number;
  };
};

function buildSummaryRecord(overrides: Partial<SummaryRecord> = {}): SummaryRecord {
  return {
    id: "doc_123",
    fileName: "contract.pdf",
    displayName: "Contract review",
    description: null,
    projectMemberships: [],
    documentType: "CONTRACT",
    status: "EXTRACTED",
    sizeBytes: 1024,
    createdAt: new Date("2026-06-17T00:00:00.000Z"),
    updatedAt: new Date("2026-06-18T00:00:00.000Z"),
    failureReason: null,
    processingRunId: null,
    processingStages: [],
    _count: {
      artifacts: 2,
      chunks: 12,
      citations: 4
    },
    ...overrides
  };
}

beforeEach(() => {
  getPrismaMock.mockReset();
});

describe("documentService", () => {
  describe("ownership", () => {
    it("allows matching owners", () => {
      expect(() => assertDocumentOwnership({ userId: "user_123" }, "user_123")).not.toThrow();
    });

    it("rejects non-owners", () => {
      expect(() => assertDocumentOwnership({ userId: "user_123" }, "user_456")).toThrow(AppError);
    });

    it("rejects archived owned documents for active document operations", async () => {
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        archivedAt: new Date("2026-06-18T00:00:00.000Z")
      });

      getPrismaMock.mockReturnValue({
        document: {
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedDocument("doc_123", "user_123")).rejects.toMatchObject({
        code: "NOT_FOUND"
      });
      expect(documentFindUniqueMock).toHaveBeenCalledWith({
        where: { id: "doc_123" }
      });
    });
  });

  describe("upload request idempotency", () => {
    it("looks up upload requests by user and request id", async () => {
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        uploadRequestId: "upload_req_123"
      });

      getPrismaMock.mockReturnValue({
        document: {
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        findDocumentByUploadRequestId({
          userId: "user_123",
          uploadRequestId: "upload_req_123"
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        userId: "user_123",
        uploadRequestId: "upload_req_123"
      });

      expect(documentFindUniqueMock).toHaveBeenCalledWith({
        where: {
          userId_uploadRequestId: {
            userId: "user_123",
            uploadRequestId: "upload_req_123"
          }
        }
      });
    });

    it("claims only failed pending upload requests for retry", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        uploadRequestId: "upload_req_123",
        status: "PENDING",
        failureReason: null,
        storagePath: "pending"
      });

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        claimFailedUploadDocumentForRetry({
          userId: "user_123",
          uploadRequestId: "upload_req_123",
          failureReason: "File upload failed. Please try again."
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "PENDING",
        failureReason: null,
        storagePath: "pending"
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          uploadRequestId: "upload_req_123",
          status: "FAILED",
          failureReason: "File upload failed. Please try again.",
          storagePath: "pending"
        },
        data: {
          status: "PENDING",
          failureReason: null
        }
      });
      expect(documentFindUniqueMock).toHaveBeenCalledWith({
        where: {
          userId_uploadRequestId: {
            userId: "user_123",
            uploadRequestId: "upload_req_123"
          }
        }
      });
    });

    it("does not claim active or already-stored upload requests for retry", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 0 });
      const documentFindUniqueMock = jest.fn();

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        claimFailedUploadDocumentForRetry({
          userId: "user_123",
          uploadRequestId: "upload_req_123",
          failureReason: "File upload failed. Please try again."
        })
      ).resolves.toBeNull();

      expect(documentFindUniqueMock).not.toHaveBeenCalled();
    });
  });

  describe("processing queue intent", () => {
    it("records the queued stage and dispatch outbox row in one transaction", async () => {
      const documentProcessingStageUpsertMock = jest.fn().mockResolvedValue({});
      const documentProcessingQueueOutboxUpsertMock = jest.fn().mockResolvedValue({ id: "outbox_123" });
      const transactionClient = {
        documentProcessingStage: {
          upsert: documentProcessingStageUpsertMock
        },
        documentProcessingQueueOutbox: {
          upsert: documentProcessingQueueOutboxUpsertMock
        }
      };
      const transactionMock = jest.fn(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        recordDocumentProcessingQueued({
          documentId: "doc_123",
          processingRunId: "run_123",
          dispatch: {
            userId: "user_123",
            eventName: "document/process.requested"
          }
        })
      ).resolves.toEqual({
        outboxId: "outbox_123"
      });

      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(documentProcessingStageUpsertMock).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          documentId_processingRunId_stage: {
            documentId: "doc_123",
            processingRunId: "run_123",
            stage: "QUEUED"
          }
        },
        update: expect.objectContaining({
          status: "RUNNING",
          completedAt: null,
          failedAt: null,
          heartbeatAt: expect.any(Date)
        }),
        create: expect.objectContaining({
          documentId: "doc_123",
          processingRunId: "run_123",
          stage: "QUEUED",
          status: "RUNNING",
          completedAt: null,
          failedAt: null,
          heartbeatAt: expect.any(Date)
        })
      }));
      expect(documentProcessingStageUpsertMock.mock.calls[0]?.[0].update).not.toHaveProperty("startedAt");
      expect(documentProcessingQueueOutboxUpsertMock).toHaveBeenCalledWith({
        where: {
          documentId_processingRunId_eventName: {
            documentId: "doc_123",
            processingRunId: "run_123",
            eventName: "document/process.requested"
          }
        },
        update: {
          userId: "user_123"
        },
        create: {
          documentId: "doc_123",
          userId: "user_123",
          processingRunId: "run_123",
          eventName: "document/process.requested",
          status: "PENDING",
          nextAttemptAt: expect.any(Date)
        },
        select: {
          id: true
        }
      });
    });
  });

  describe("processing status transitions", () => {
    it("initializes worker stages without overwriting queued timing", async () => {
      const documentProcessingStageUpsertMock = jest.fn().mockResolvedValue({});
      const transactionClient = {
        documentProcessingStage: {
          upsert: documentProcessingStageUpsertMock
        }
      };
      const transactionMock = jest.fn(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await initializeDocumentProcessingStages({
        documentId: "doc_123",
        processingRunId: "run_123"
      });

      expect(documentProcessingStageUpsertMock).not.toHaveBeenCalledWith(expect.objectContaining({
        where: {
          documentId_processingRunId_stage: {
            documentId: "doc_123",
            processingRunId: "run_123",
            stage: "QUEUED"
          }
        }
      }));
      expect(documentProcessingStageUpsertMock).toHaveBeenCalledTimes(5);
    });

    it("appends an attempt record when a processing stage completes", async () => {
      const startedAt = new Date("2026-06-17T00:00:00.000Z");
      const completedAt = new Date("2026-06-17T00:00:02.000Z");
      const documentProcessingStageUpsertMock = jest.fn().mockResolvedValue({
        stage: "TEXT_EXTRACTION",
        status: "COMPLETED",
        metrics: {
          provider: "PDF_PARSE",
          pageCount: 3,
          durationMs: 2000
        },
        failureReason: null,
        startedAt,
        completedAt,
        failedAt: null
      });
      const documentProcessingStageAttemptAggregateMock = jest.fn().mockResolvedValue({
        _max: {
          attemptNumber: 1
        }
      });
      const documentProcessingStageAttemptCreateMock = jest.fn().mockResolvedValue({});
      const transactionClient = {
        documentProcessingStage: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: documentProcessingStageUpsertMock
        },
        documentProcessingStageAttempt: {
          findFirst: jest.fn().mockResolvedValue(null),
          aggregate: documentProcessingStageAttemptAggregateMock,
          create: documentProcessingStageAttemptCreateMock
        }
      };
      const transactionMock = jest.fn(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await completeDocumentProcessingStage({
        documentId: "doc_123",
        processingRunId: "run_123",
        stage: "TEXT_EXTRACTION",
        metrics: {
          provider: "PDF_PARSE",
          pageCount: 3,
          durationMs: 2000
        }
      });

      expect(documentProcessingStageAttemptAggregateMock).toHaveBeenCalledWith({
        where: {
          documentId: "doc_123",
          processingRunId: "run_123",
          stage: "TEXT_EXTRACTION"
        },
        _max: {
          attemptNumber: true
        }
      });
      expect(documentProcessingStageAttemptCreateMock).toHaveBeenCalledWith({
        data: {
          documentId: "doc_123",
          processingRunId: "run_123",
          stage: "TEXT_EXTRACTION",
          attemptNumber: 2,
          status: "COMPLETED",
          metrics: {
            provider: "PDF_PARSE",
            pageCount: 3,
            durationMs: 2000
          },
          failureReason: null,
          failureCode: null,
          startedAt,
          completedAt,
          failedAt: null,
          skippedAt: null,
          durationMs: 2000
        }
      });
    });

    it("records failed stage attempt timing without raw provider details", async () => {
      const startedAt = new Date("2026-06-17T00:00:00.000Z");
      const failedAt = new Date("2026-06-17T00:00:03.000Z");
      const documentProcessingStageUpsertMock = jest.fn().mockResolvedValue({
        stage: "EMBEDDING_INDEXING",
        status: "FAILED",
        metrics: {
          chunkCount: 4,
          indexedChunkCount: 1
        },
        failureReason: "Embedding indexing failed. Please retry document processing.",
        startedAt,
        completedAt: null,
        failedAt
      });
      const documentProcessingStageAttemptCreateMock = jest.fn().mockResolvedValue({});
      const transactionClient = {
        documentProcessingStage: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: documentProcessingStageUpsertMock
        },
        documentProcessingStageAttempt: {
          findFirst: jest.fn().mockResolvedValue(null),
          aggregate: jest.fn().mockResolvedValue({
            _max: {
              attemptNumber: null
            }
          }),
          create: documentProcessingStageAttemptCreateMock
        }
      };
      const transactionMock = jest.fn(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await failDocumentProcessingStage({
        documentId: "doc_123",
        processingRunId: "run_123",
        stage: "EMBEDDING_INDEXING",
        failureReason: "Embedding indexing failed. Please retry document processing.",
        metrics: {
          chunkCount: 4,
          indexedChunkCount: 1
        }
      });

      expect(documentProcessingStageAttemptCreateMock).toHaveBeenCalledWith({
        data: expect.objectContaining({
          attemptNumber: 1,
          status: "FAILED",
          metrics: {
            chunkCount: 4,
            indexedChunkCount: 1
          },
          failureReason: "Embedding indexing failed. Please retry document processing.",
          failedAt,
          durationMs: 3000
        })
      });
      expect(documentProcessingStageAttemptCreateMock.mock.calls[0]?.[0].data.failureReason).not.toContain("provider payload");
    });

    it("does not append a duplicate attempt when a terminal stage is written again", async () => {
      const completedAt = new Date("2026-06-17T00:00:02.000Z");
      const previousStage = {
        stage: "TEXT_EXTRACTION",
        status: "COMPLETED",
        metrics: {
          durationMs: 2000
        },
        failureReason: null,
        startedAt: new Date("2026-06-17T00:00:00.000Z"),
        completedAt,
        failedAt: null
      };
      const documentProcessingStageAttemptCreateMock = jest.fn();
      const transactionClient = {
        documentProcessingStage: {
          findUnique: jest.fn().mockResolvedValue(previousStage),
          upsert: jest.fn().mockResolvedValue(previousStage)
        },
        documentProcessingStageAttempt: {
          findFirst: jest.fn(),
          aggregate: jest.fn(),
          create: documentProcessingStageAttemptCreateMock
        }
      };
      const transactionMock = jest.fn(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await completeDocumentProcessingStage({
        documentId: "doc_123",
        processingRunId: "run_123",
        stage: "TEXT_EXTRACTION",
        metrics: {
          durationMs: 2000
        }
      });

      expect(transactionClient.documentProcessingStageAttempt.findFirst).not.toHaveBeenCalled();
      expect(transactionClient.documentProcessingStageAttempt.aggregate).not.toHaveBeenCalled();
      expect(documentProcessingStageAttemptCreateMock).not.toHaveBeenCalled();
    });

    it("suppresses duplicate attempt-number races after the current stage is updated", async () => {
      const startedAt = new Date("2026-06-17T00:00:00.000Z");
      const completedAt = new Date("2026-06-17T00:00:02.000Z");
      const documentProcessingStageUpsertMock = jest.fn().mockResolvedValue({
        stage: "TEXT_EXTRACTION",
        status: "COMPLETED",
        metrics: {
          durationMs: 2000
        },
        failureReason: null,
        startedAt,
        completedAt,
        failedAt: null
      });
      const transactionClient = {
        documentProcessingStage: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: documentProcessingStageUpsertMock
        },
        documentProcessingStageAttempt: {
          findFirst: jest.fn().mockResolvedValue(null),
          aggregate: jest.fn().mockResolvedValue({
            _max: {
              attemptNumber: 0
            }
          }),
          create: jest.fn().mockRejectedValue({
            code: "P2002"
          })
        }
      };
      const transactionMock = jest.fn(async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(completeDocumentProcessingStage({
        documentId: "doc_123",
        processingRunId: "run_123",
        stage: "TEXT_EXTRACTION",
        metrics: {
          durationMs: 2000
        }
      })).resolves.toBeUndefined();

      expect(documentProcessingStageUpsertMock).toHaveBeenCalled();
      expect(transactionClient.documentProcessingStageAttempt.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          attemptNumber: 1
        })
      }));
    });

    it("allows pending and failed documents to start processing", () => {
      expect(canStartProcessing("PENDING")).toBe(true);
      expect(canStartProcessing("FAILED")).toBe(true);
    });

    it("blocks documents that are already processing or extracted", () => {
      expect(canStartProcessing("PROCESSING")).toBe(false);
      expect(canStartProcessing("EXTRACTED")).toBe(false);
    });

    it("throws a conflict error when processing cannot start", () => {
      expect(() => assertDocumentCanStartProcessing({ status: "PROCESSING" })).toThrow(AppError);
    });

    it("allows retrying stale processing documents", () => {
      const now = new Date();
      const staleDocument = {
        status: "PROCESSING" as const,
        processingRunId: "run_123",
        updatedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 1_000)
      };

      expect(isRetryableStaleProcessingDocument(staleDocument, now)).toBe(true);
      expect(() => assertDocumentCanStartProcessing(staleDocument)).not.toThrow();
    });

    it("keeps fresh processing documents blocked", () => {
      const now = new Date();
      const freshDocument = {
        status: "PROCESSING" as const,
        processingRunId: "run_123",
        updatedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS + 1_000)
      };

      expect(isRetryableStaleProcessingDocument(freshDocument, now)).toBe(false);
      expect(() => assertDocumentCanStartProcessing(freshDocument)).toThrow(AppError);
    });

    it("uses the active stage heartbeat before treating processing as stale", () => {
      const now = new Date();
      const stageFreshDocument = {
        status: "PROCESSING" as const,
        processingRunId: "run_123",
        updatedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 60_000),
        processingStages: [
          {
            processingRunId: "run_123",
            stage: "EMBEDDING_INDEXING" as const,
            status: "RUNNING" as const,
            metrics: {
              chunkCount: 129,
              indexedChunkCount: 82
            },
            failureReason: null,
            startedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 60_000),
            completedAt: null,
            failedAt: null,
            heartbeatAt: new Date(now.getTime() - 1_000),
            updatedAt: new Date(now.getTime() - 1_000)
          }
        ]
      };

      expect(isRetryableStaleProcessingDocument(stageFreshDocument, now)).toBe(false);
      expect(() => assertDocumentCanStartProcessing(stageFreshDocument)).toThrow(AppError);
    });

    it("marks a stale incomplete stage stalled even when no stage is currently running", () => {
      const now = new Date();
      const staleUpdatedAt = new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 1_000);

      expect(buildDocumentProcessingState({
        status: "PROCESSING",
        failureReason: null,
        updatedAt: staleUpdatedAt,
        pageCount: null,
        processingRunId: "run_123",
        processingStages: [
          {
            processingRunId: "run_123",
            stage: "TEXT_EXTRACTION",
            status: "COMPLETED",
            metrics: {
              pageCount: 12
            },
            failureReason: null,
            startedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 5_000),
            completedAt: staleUpdatedAt,
            failedAt: null,
            heartbeatAt: staleUpdatedAt,
            updatedAt: staleUpdatedAt
          },
          {
            processingRunId: "run_123",
            stage: "EMBEDDING_INDEXING",
            status: "PENDING",
            metrics: {
              chunkCount: 129,
              indexedChunkCount: 82
            },
            failureReason: null,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            heartbeatAt: null,
            updatedAt: staleUpdatedAt
          }
        ]
      }, undefined, now)).toMatchObject({
        currentStage: "EMBEDDING_INDEXING",
        stageStatus: "PENDING",
        retryable: true,
        stalled: true,
        message: "Indexing document appears stalled. Retry processing.",
        progress: {
          totalChunks: 129,
          indexedChunks: 82,
          pageCount: 12,
          percent: 64
        }
      });
    });
  });

  describe("listDocumentSummariesForUser", () => {
    it("filters and paginates in the database while selecting artifact counts only", async () => {
      const createdFrom = new Date("2026-06-01T00:00:00.000Z");
      const documentFindManyMock = jest.fn().mockReturnValue([buildSummaryRecord()]);
      const documentCountMock = jest.fn().mockReturnValue(12);
      const projectDocumentFindManyMock = jest.fn().mockResolvedValue([]);
      const documentProcessingStageFindManyMock = jest.fn().mockResolvedValue([]);
      const transactionMock = jest.fn(async (queries: unknown[]) => queries);

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock,
        document: {
          findMany: documentFindManyMock,
          count: documentCountMock
        },
        projectDocument: {
          findMany: projectDocumentFindManyMock
        },
        documentProcessingStage: {
          findMany: documentProcessingStageFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listDocumentSummariesForUser("user_123", {
          query: "contract",
          createdFrom,
          projectId: "project_123",
          status: "EXTRACTED",
          skip: 50,
          take: 50
        })
      ).resolves.toEqual({
        totalCount: 12,
        hasNextPage: false,
        totalCountExact: true,
        documents: [
          {
            id: "doc_123",
            fileName: "contract.pdf",
            displayName: "Contract review",
            description: null,
            project: null,
            documentType: "CONTRACT",
            status: "EXTRACTED",
            processingRunId: null,
            uploadDate: "2026-06-17T00:00:00.000Z",
            updatedAt: "2026-06-18T00:00:00.000Z",
            artifactCount: 2,
            failureReason: null,
            processingState: {
              currentStage: "READY_FOR_CHECKLIST",
              stageStatus: "COMPLETED",
              progress: {
                totalChunks: 0,
                indexedChunks: 0,
                pageCount: null,
                percent: 0
              },
              retryable: false,
              stalled: false,
              message: "Ready for checklist",
              stages: []
            }
          }
        ]
      });

      expect(documentFindManyMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          archivedAt: null,
          OR: [
            { id: "contract" },
            {
              fileName: {
                contains: "contract",
                mode: "insensitive"
              }
            },
            {
              displayName: {
                contains: "contract",
                mode: "insensitive"
              }
            }
          ],
          createdAt: {
            gte: createdFrom
          },
          projectMemberships: {
            some: {
              userId: "user_123",
              projectId: "project_123",
              project: {
                userId: "user_123",
                archivedAt: null
              }
            }
          },
          status: "EXTRACTED"
        },
        select: expect.objectContaining({
          _count: {
            select: {
              artifacts: true
            }
          }
        }),
        orderBy: { createdAt: "desc" },
        skip: 50,
        take: 50
      });
      expect(documentFindManyMock.mock.calls[0]?.[0].select).not.toHaveProperty("projectMemberships");
      expect(documentFindManyMock.mock.calls[0]?.[0].select).not.toHaveProperty("processingStages");
      expect(projectDocumentFindManyMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          documentId: {
            in: ["doc_123"]
          },
          project: {
            userId: "user_123",
            archivedAt: null
          }
        },
        select: expect.objectContaining({
          documentId: true,
          project: expect.any(Object)
        }),
        orderBy: [
          { documentId: "asc" },
          { createdAt: "desc" }
        ]
      });
      expect(documentProcessingStageFindManyMock).not.toHaveBeenCalled();
      expect(documentCountMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          archivedAt: null,
          OR: [
            { id: "contract" },
            {
              fileName: {
                contains: "contract",
                mode: "insensitive"
              }
            },
            {
              displayName: {
                contains: "contract",
                mode: "insensitive"
              }
            }
          ],
          createdAt: {
            gte: createdFrom
          },
          projectMemberships: {
            some: {
              userId: "user_123",
              projectId: "project_123",
              project: {
                userId: "user_123",
                archivedAt: null
              }
            }
          },
          status: "EXTRACTED"
        }
      });
      expect(transactionMock).toHaveBeenCalledTimes(1);
    });

    it("can skip the exact count query for list-page pagination", async () => {
      const documentFindManyMock = jest.fn().mockReturnValue([buildSummaryRecord(), buildSummaryRecord({ id: "doc_456" })]);
      const documentCountMock = jest.fn();
      const projectDocumentFindManyMock = jest.fn().mockResolvedValue([]);
      const documentProcessingStageFindManyMock = jest.fn().mockResolvedValue([]);

      getPrismaMock.mockReturnValue({
        document: {
          findMany: documentFindManyMock,
          count: documentCountMock
        },
        projectDocument: {
          findMany: projectDocumentFindManyMock
        },
        documentProcessingStage: {
          findMany: documentProcessingStageFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listDocumentSummariesForUser("user_123", {
          skip: 0,
          take: 1,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        totalCount: 2,
        hasNextPage: true,
        totalCountExact: false,
        documents: [
          expect.objectContaining({
            id: "doc_123"
          })
        ]
      });

      expect(documentFindManyMock).toHaveBeenCalledWith(expect.objectContaining({
        skip: 0,
        take: 2
      }));
      expect(documentCountMock).not.toHaveBeenCalled();
    });

    it("loads processing stages only for visible documents with active processing state", async () => {
      const stageStartedAt = new Date(Date.now() - 60_000);
      const stageHeartbeatAt = new Date(Date.now() - 30_000);
      const processingRecord = buildSummaryRecord({
        id: "doc_processing",
        status: "PROCESSING",
        processingRunId: "run_123"
      });
      const documentFindManyMock = jest.fn().mockReturnValue([processingRecord]);
      const documentCountMock = jest.fn();
      const projectDocumentFindManyMock = jest.fn().mockResolvedValue([]);
      const documentProcessingStageFindManyMock = jest.fn().mockResolvedValue([
        {
          documentId: "doc_processing",
          processingRunId: "run_123",
          stage: "TEXT_EXTRACTION",
          status: "RUNNING",
          metrics: null,
          failureReason: null,
          startedAt: stageStartedAt,
          completedAt: null,
          failedAt: null,
          heartbeatAt: stageHeartbeatAt,
          updatedAt: stageHeartbeatAt
        }
      ]);

      getPrismaMock.mockReturnValue({
        document: {
          findMany: documentFindManyMock,
          count: documentCountMock
        },
        projectDocument: {
          findMany: projectDocumentFindManyMock
        },
        documentProcessingStage: {
          findMany: documentProcessingStageFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listDocumentSummariesForUser("user_123", {
          skip: 0,
          take: 1,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        totalCount: 1,
        hasNextPage: false,
        totalCountExact: true,
        documents: [
          expect.objectContaining({
            id: "doc_processing",
            processingState: expect.objectContaining({
              currentStage: "TEXT_EXTRACTION",
              stageStatus: "RUNNING",
              message: "Extracting text"
            })
          })
        ]
      });

      expect(documentProcessingStageFindManyMock).toHaveBeenCalledWith({
        where: {
          documentId: {
            in: ["doc_processing"]
          }
        },
        select: expect.objectContaining({
          documentId: true,
          stage: true,
          status: true
        }),
        orderBy: [
          { documentId: "asc" },
          { updatedAt: "desc" },
          { createdAt: "desc" }
        ]
      });
    });

    it("bounds invalid pagination inputs", async () => {
      const documentFindManyMock = jest.fn().mockReturnValue([]);
      const documentCountMock = jest.fn().mockReturnValue(0);
      const transactionMock = jest.fn(async (queries: unknown[]) => queries);

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock,
        document: {
          findMany: documentFindManyMock,
          count: documentCountMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await listDocumentSummariesForUser("user_123", {
        skip: -10,
        take: 500
      });

      expect(documentFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 0,
          take: 100
        })
      );
    });
  });

  describe("listDocumentTableSummariesForUser", () => {
    it("loads visible table rows with project labels in a single list query", async () => {
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          id: "doc_table",
          fileName: "contract.pdf",
          displayName: "Contract review",
          description: null,
          documentType: "CONTRACT",
          status: "EXTRACTED",
          createdAt: new Date("2026-06-17T00:00:00.000Z"),
          updatedAt: new Date("2026-06-18T00:00:00.000Z"),
          failureReason: null,
          processingRunId: null,
          projectId: "project_123",
          projectName: "Credit Agreement"
        }
      ]);
      const documentProcessingStageFindManyMock = jest.fn();

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        documentProcessingStage: {
          findMany: documentProcessingStageFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listDocumentTableSummariesForUser("user_123", {
          query: "contract",
          createdFrom: new Date("2026-06-01T00:00:00.000Z"),
          projectId: "project_123",
          status: "EXTRACTED",
          take: 12,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        totalCount: 1,
        hasPreviousPage: false,
        hasNextPage: false,
        totalCountExact: true,
        previousCursor: null,
        nextCursor: null,
        documents: [
          expect.objectContaining({
            id: "doc_table",
            project: expect.objectContaining({
              id: "project_123",
              name: "Credit Agreement"
            }),
            artifactCount: 0,
            processingState: expect.objectContaining({
              currentStage: "READY_FOR_CHECKLIST",
              stageStatus: "COMPLETED"
            })
          })
        ]
      });

      expect(queryRawMock).toHaveBeenCalledTimes(1);
      expect(documentProcessingStageFindManyMock).not.toHaveBeenCalled();
    });

    it("loads processing stages for active table rows only", async () => {
      const stageStartedAt = new Date(Date.now() - 60_000);
      const stageHeartbeatAt = new Date(Date.now() - 30_000);
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          id: "doc_processing",
          fileName: "processing.pdf",
          displayName: "Processing document",
          description: null,
          documentType: "UNKNOWN",
          status: "PROCESSING",
          createdAt: new Date("2026-06-17T00:00:00.000Z"),
          updatedAt: new Date("2026-06-18T00:00:00.000Z"),
          failureReason: null,
          processingRunId: "run_123",
          projectId: null,
          projectName: null
        }
      ]);
      const documentProcessingStageFindManyMock = jest.fn().mockResolvedValue([
        {
          documentId: "doc_processing",
          processingRunId: "run_123",
          stage: "TEXT_EXTRACTION",
          status: "RUNNING",
          metrics: null,
          failureReason: null,
          startedAt: stageStartedAt,
          completedAt: null,
          failedAt: null,
          heartbeatAt: stageHeartbeatAt,
          updatedAt: stageHeartbeatAt
        }
      ]);

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        documentProcessingStage: {
          findMany: documentProcessingStageFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listDocumentTableSummariesForUser("user_123", {
          skip: 0,
          take: 12,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        totalCount: 1,
        hasPreviousPage: false,
        hasNextPage: false,
        totalCountExact: true,
        previousCursor: null,
        nextCursor: null,
        documents: [
          expect.objectContaining({
            id: "doc_processing",
            processingState: expect.objectContaining({
              currentStage: "TEXT_EXTRACTION",
              stageStatus: "RUNNING",
              message: "Extracting text"
            })
          })
        ]
      });

      expect(documentProcessingStageFindManyMock).toHaveBeenCalledWith({
        where: {
          documentId: {
            in: ["doc_processing"]
          }
        },
        select: expect.objectContaining({
          documentId: true,
          stage: true,
          status: true
        }),
        orderBy: [
          { documentId: "asc" },
          { updatedAt: "desc" },
          { createdAt: "desc" }
        ]
      });
    });

    it("returns stable cursor metadata for previous-page table navigation", async () => {
      const docAAt = new Date("2026-06-18T10:00:00.000Z");
      const docBAt = new Date("2026-06-18T09:00:00.000Z");
      const docCAt = new Date("2026-06-18T08:00:00.000Z");
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          id: "doc_c",
          fileName: "c.pdf",
          displayName: "Document C",
          description: null,
          documentType: "CONTRACT",
          status: "EXTRACTED",
          createdAt: docCAt,
          updatedAt: docCAt,
          failureReason: null,
          processingRunId: null,
          projectId: null,
          projectName: null
        },
        {
          id: "doc_b",
          fileName: "b.pdf",
          displayName: "Document B",
          description: null,
          documentType: "CONTRACT",
          status: "EXTRACTED",
          createdAt: docBAt,
          updatedAt: docBAt,
          failureReason: null,
          processingRunId: null,
          projectId: null,
          projectName: null
        },
        {
          id: "doc_a",
          fileName: "a.pdf",
          displayName: "Document A",
          description: null,
          documentType: "CONTRACT",
          status: "EXTRACTED",
          createdAt: docAAt,
          updatedAt: docAAt,
          failureReason: null,
          processingRunId: null,
          projectId: null,
          projectName: null
        }
      ]);
      const documentProcessingStageFindManyMock = jest.fn();

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        documentProcessingStage: {
          findMany: documentProcessingStageFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listDocumentTableSummariesForUser("user_123", {
          before: encodeDocumentListCursorForTest("doc_d", new Date("2026-06-18T07:00:00.000Z")),
          take: 2,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        totalCount: 3,
        hasPreviousPage: true,
        hasNextPage: true,
        totalCountExact: false,
        previousCursor: encodeDocumentListCursorForTest("doc_b", docBAt),
        nextCursor: encodeDocumentListCursorForTest("doc_c", docCAt),
        documents: [
          expect.objectContaining({
            id: "doc_b"
          }),
          expect.objectContaining({
            id: "doc_c"
          })
        ]
      });

      expect(documentProcessingStageFindManyMock).not.toHaveBeenCalled();
    });
  });

  describe("listProjectDocumentSummariesForUser", () => {
    it("loads project document navigation rows with checklist readiness state", async () => {
      const projectDocumentFindManyMock = jest.fn().mockReturnValue([
        {
          document: {
            id: "doc_project",
            fileName: "project-contract.pdf",
            displayName: "Project contract",
            status: "PROCESSING",
            failureReason: null,
            pageCount: null,
            processingRunId: null,
            processingStages: [],
            _count: {
              chunks: 3
            },
            updatedAt: new Date("2026-06-23T18:00:00.000Z")
          }
        }
      ]);
      const projectDocumentCountMock = jest.fn().mockReturnValue(1);
      const transactionMock = jest.fn(async (queries: unknown[]) => queries);
      const queryRawMock = jest.fn().mockResolvedValue([{ documentId: "doc_project", indexedChunkCount: 0 }]);

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock,
        $queryRaw: queryRawMock,
        projectDocument: {
          findMany: projectDocumentFindManyMock,
          count: projectDocumentCountMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listProjectDocumentSummariesForUser("user_123", "project_123", {
          skip: -1,
          take: 500
        })
      ).resolves.toEqual({
        totalCount: 1,
        hasNextPage: false,
        totalCountExact: true,
        documents: [
          {
            id: "doc_project",
            fileName: "project-contract.pdf",
            displayName: "Project contract",
            status: "PROCESSING",
            processingState: expect.objectContaining({
              currentStage: "TEXT_EXTRACTION",
              stageStatus: "RUNNING",
              progress: {
                totalChunks: 3,
                indexedChunks: 0,
                pageCount: null,
                percent: 0
              },
              message: "Extracting text"
            }),
            updatedAt: "2026-06-23T18:00:00.000Z"
          }
        ]
      });

      expect(projectDocumentFindManyMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          projectId: "project_123",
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
          document: {
            select: {
              id: true,
              fileName: true,
              displayName: true,
              status: true,
              updatedAt: true,
              failureReason: true,
              pageCount: true,
              processingRunId: true,
              processingStages: expect.any(Object),
              _count: {
                select: {
                  chunks: true
                }
              }
            }
          }
        },
        orderBy: { createdAt: "desc" },
        skip: 0,
        take: 100
      });
      expect(projectDocumentCountMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          projectId: "project_123",
          project: {
            userId: "user_123",
            archivedAt: null
          },
          document: {
            userId: "user_123",
            archivedAt: null
          }
        }
      });
    });

    it("can skip the exact membership count for project detail navigation", async () => {
      const projectDocumentFindManyMock = jest.fn().mockReturnValue([
        {
          document: {
            id: "doc_project",
            fileName: "project-contract.pdf",
            displayName: "Project contract",
            status: "PROCESSING",
            failureReason: null,
            pageCount: null,
            processingRunId: null,
            processingStages: [],
            _count: {
              chunks: 1
            },
            updatedAt: new Date("2026-06-23T18:00:00.000Z")
          }
        },
        {
          document: {
            id: "doc_project_next",
            fileName: "next-contract.pdf",
            displayName: "Next contract",
            status: "PENDING",
            failureReason: null,
            pageCount: null,
            processingRunId: null,
            processingStages: [],
            _count: {
              chunks: 0
            },
            updatedAt: new Date("2026-06-24T18:00:00.000Z")
          }
        }
      ]);
      const projectDocumentCountMock = jest.fn();
      const queryRawMock = jest.fn().mockResolvedValue([{ documentId: "doc_project", indexedChunkCount: 0 }]);

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        projectDocument: {
          findMany: projectDocumentFindManyMock,
          count: projectDocumentCountMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listProjectDocumentSummariesForUser("user_123", "project_123", {
          take: 1,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        totalCount: 2,
        hasNextPage: true,
        totalCountExact: false,
        documents: [
          {
            id: "doc_project",
            fileName: "project-contract.pdf",
            displayName: "Project contract",
            status: "PROCESSING",
            processingState: expect.objectContaining({
              currentStage: "TEXT_EXTRACTION",
              stageStatus: "RUNNING",
              progress: {
                totalChunks: 1,
                indexedChunks: 0,
                pageCount: null,
                percent: 0
              },
              message: "Extracting text"
            }),
            updatedAt: "2026-06-23T18:00:00.000Z"
          }
        ]
      });

      expect(projectDocumentFindManyMock).toHaveBeenCalledWith(expect.objectContaining({
        skip: 0,
        take: 2
      }));
      expect(projectDocumentCountMock).not.toHaveBeenCalled();
    });
  });

  describe("getDocumentDashboardSummary", () => {
    it("loads counts and only the bounded rows shown on the dashboard", async () => {
      const activeRecord = buildSummaryRecord({
        id: "doc_processing",
        status: "PROCESSING",
        _count: { artifacts: 0, chunks: 390, citations: 0 }
      });
      const latestRecord = buildSummaryRecord({
        id: "doc_latest",
        status: "EXTRACTED",
        _count: { artifacts: 3, chunks: 847, citations: 6 }
      });
      const failedRecord = buildSummaryRecord({
        id: "doc_failed",
        status: "FAILED",
        failureReason: "OCR failed.",
        _count: { artifacts: 1, chunks: 0, citations: 0 }
      });
      const documentGroupByMock = jest.fn().mockReturnValue([
        { status: "PENDING", _count: { _all: 1 } },
        { status: "PROCESSING", _count: { _all: 2 } },
        { status: "EXTRACTED", _count: { _all: 3 } },
        { status: "FAILED", _count: { _all: 4 } }
      ]);
      const documentFindManyMock = jest.fn().mockReturnValueOnce([activeRecord]).mockReturnValueOnce([latestRecord]).mockReturnValueOnce([failedRecord]);
      const agentMessageCountMock = jest.fn().mockReturnValueOnce(8).mockReturnValueOnce(2);
      const agentMessageCitationCountMock = jest.fn().mockReturnValue(15);
      const documentCountMock = jest.fn().mockReturnValue(1);
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          documentId: "doc_processing",
          indexedChunkCount: BigInt(80)
        },
        {
          documentId: "doc_latest",
          indexedChunkCount: BigInt(847)
        }
      ]);
      const agentConversationFindManyMock = jest
        .fn()
        .mockReturnValueOnce([
          {
            id: "conversation_1",
            updatedAt: new Date("2026-06-18T00:00:00.000Z"),
            document: {
              id: "doc_processing",
              fileName: "contract.pdf"
            },
            messages: [
              {
                id: "answer_1",
                role: "assistant",
                content: "The contract renews annually.",
                createdAt: new Date("2026-06-18T00:01:00.000Z"),
                _count: { citations: 2 }
              },
              {
                id: "question_1",
                role: "user",
                content: "What is the renewal term?",
                createdAt: new Date("2026-06-18T00:00:00.000Z"),
                _count: { citations: 0 }
              }
            ]
          }
        ])
        .mockReturnValueOnce([
          {
            documentId: "doc_processing",
            _count: {
              messages: 1
            }
          }
        ]);

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          groupBy: documentGroupByMock,
          findMany: documentFindManyMock,
          count: documentCountMock
        },
        agentMessage: {
          count: agentMessageCountMock
        },
        agentMessageCitation: {
          count: agentMessageCitationCountMock
        },
        agentConversation: {
          findMany: agentConversationFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getDocumentDashboardSummary("user_123")).resolves.toMatchObject({
        totalDocuments: 10,
        pendingDocuments: 1,
        processingDocuments: 2,
        extractedDocuments: 3,
        failedDocumentCount: 4,
        totalQuestions: 8,
        totalCitations: 15,
        documentsAddedThisWeek: 1,
        questionsAskedThisWeek: 2,
        recentDocuments: [
          {
            id: "doc_processing",
            artifactCount: 0,
            chunkCount: 390,
            questionCount: 1,
            processingState: {
              progress: {
                totalChunks: 390,
                indexedChunks: 80
              }
            }
          }
        ],
        failedDocuments: [
          {
            id: "doc_failed",
            failureReason: "OCR failed.",
            artifactCount: 1
          }
        ],
        recentQuestions: [
          {
            id: "question_1",
            documentId: "doc_processing",
            question: "What is the renewal term?",
            citationCount: 2
          }
        ]
      });
      expect(queryRawMock).toHaveBeenCalledTimes(1);

      expect(documentGroupByMock).toHaveBeenCalledWith({
        by: ["status"],
        where: { userId: "user_123", archivedAt: null },
        orderBy: { status: "asc" },
        _count: { _all: true }
      });
      expect(documentFindManyMock).toHaveBeenNthCalledWith(1, {
        where: {
          userId: "user_123",
          archivedAt: null,
          status: { in: ["PENDING", "PROCESSING", "FAILED"] }
        },
        select: expect.objectContaining({
          _count: expect.objectContaining({
            select: expect.objectContaining({
              artifacts: true,
              chunks: true,
              citations: true
            })
          })
        }),
        orderBy: { createdAt: "desc" },
        take: 6
      });
      expect(documentFindManyMock.mock.calls[0]?.[0].select).not.toHaveProperty("conversations");
      expect(documentFindManyMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { userId: "user_123", archivedAt: null },
          take: 6
        })
      );
      expect(documentFindManyMock).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          where: {
            userId: "user_123",
            archivedAt: null,
            status: "FAILED"
          },
          take: 3
        })
      );
      expect(agentMessageCountMock).toHaveBeenCalledTimes(2);
      expect(agentMessageCitationCountMock).toHaveBeenCalledWith({
        where: {
          document: {
            userId: "user_123"
          }
        }
      });
      expect(documentCountMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          archivedAt: null,
          createdAt: {
            gte: expect.any(Date)
          }
        }
      });
      expect(agentConversationFindManyMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: {
            userId: "user_123",
            document: {
              userId: "user_123"
            }
          },
          take: 4
        })
      );
      expect(agentConversationFindManyMock).toHaveBeenNthCalledWith(2, {
        where: {
          userId: "user_123",
          documentId: {
            in: ["doc_processing", "doc_latest", "doc_failed"]
          },
          document: {
            userId: "user_123"
          }
        },
        select: expect.objectContaining({
          documentId: true,
          _count: {
            select: {
              messages: {
                where: {
                  role: "user"
                }
              }
            }
          }
        })
      });
    });

    it("uses persisted embedding counts for extracted dashboard progress", async () => {
      const latestRecord = buildSummaryRecord({
        id: "doc_latest",
        status: "EXTRACTED",
        _count: { artifacts: 3, chunks: 129, citations: 6 }
      });
      const documentGroupByMock = jest.fn().mockReturnValue([
        { status: "EXTRACTED", _count: { _all: 1 } }
      ]);
      const documentFindManyMock = jest.fn().mockReturnValueOnce([]).mockReturnValueOnce([latestRecord]).mockReturnValueOnce([]);
      const documentCountMock = jest.fn().mockReturnValue(1);
      const agentConversationFindManyMock = jest.fn().mockReturnValue([]);
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          documentId: "doc_latest",
          indexedChunkCount: BigInt(80)
        }
      ]);

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          groupBy: documentGroupByMock,
          findMany: documentFindManyMock,
          count: documentCountMock
        },
        agentConversation: {
          findMany: agentConversationFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getDashboardDocumentOverview("user_123")).resolves.toMatchObject({
        recentDocuments: [
          {
            id: "doc_latest",
            chunkCount: 129,
            processingState: {
              progress: {
                totalChunks: 129,
                indexedChunks: 80,
                percent: 62
              }
            }
          }
        ]
      });
      expect(queryRawMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("getOwnedDocumentWorkspaceShell", () => {
    it("returns an owned document shell without loading review relations", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        fileName: "contract.pdf",
        displayName: "Contract review",
        description: null,
        projectMemberships: [],
        mimeType: "application/pdf",
        sizeBytes: 1024,
        documentType: "CONTRACT",
        status: "EXTRACTED",
        pageCount: 12,
        failureReason: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-18T00:00:00.000Z"),
        extraction: null,
        artifacts: [],
        _count: {
          chunks: 129
        }
      });
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          indexedChunkCount: BigInt(129)
        }
      ]);

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          findFirst: documentFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedDocumentWorkspaceShell("doc_123", "user_123")).resolves.toMatchObject({
        id: "doc_123",
        contentLoaded: false,
        workspaceLoaded: false,
        recentMessages: [],
        checklistRun: null,
        indexingProgress: {
          totalChunks: 129,
          indexedChunks: 129
        }
      });
      expect(documentFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("conversations");
      expect(documentFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("checklistRuns");
      expect(documentFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("rawText");
    });

    it("can skip the raw indexed chunk fallback for fast initial navigation shells", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        fileName: "contract.pdf",
        displayName: "Contract review",
        description: null,
        projectMemberships: [],
        mimeType: "application/pdf",
        sizeBytes: 1024,
        documentType: "CONTRACT",
        status: "EXTRACTED",
        processingRunId: null,
        pageCount: 12,
        failureReason: null,
        processingStages: [],
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-18T00:00:00.000Z"),
        extraction: null,
        artifacts: [],
        _count: {
          chunks: 129
        }
      });
      const queryRawMock = jest.fn();

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          findFirst: documentFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedDocumentWorkspaceShell("doc_123", "user_123", {
        allowIndexedChunkCountFallback: false
      })).resolves.toMatchObject({
        id: "doc_123",
        contentLoaded: false,
        workspaceLoaded: false,
        indexingProgress: {
          totalChunks: 129,
          indexedChunks: 129
        }
      });
      expect(queryRawMock).not.toHaveBeenCalled();
    });
  });

  describe("getOwnedDocumentWorkspaceSummary", () => {
    it("returns owned document chunk indexing progress", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        fileName: "contract.pdf",
        displayName: "Contract review",
        description: null,
        projectMemberships: [],
        mimeType: "application/pdf",
        sizeBytes: 1024,
        documentType: "CONTRACT",
        status: "PROCESSING",
        processingRunId: "run_123",
        pageCount: 12,
        failureReason: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-18T00:00:00.000Z"),
        processingStages: [
          {
            processingRunId: "run_123",
            stage: "EMBEDDING_INDEXING",
            status: "RUNNING",
            metrics: {
              chunkCount: 129,
              indexedChunkCount: 80
            },
            failureReason: null,
            startedAt: new Date("2026-06-18T00:00:00.000Z"),
            completedAt: null,
            failedAt: null,
            heartbeatAt: new Date("2026-06-18T00:00:00.000Z"),
            updatedAt: new Date("2026-06-18T00:00:00.000Z")
          }
        ],
        extraction: null,
        artifacts: [],
        _count: {
          chunks: 129
        },
        checklistRuns: []
      });
      const queryRawMock = jest.fn().mockResolvedValue([
        {
          indexedChunkCount: BigInt(80)
        }
      ]);

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          findFirst: documentFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedDocumentWorkspaceSummary("doc_123", "user_123")).resolves.toMatchObject({
        id: "doc_123",
        workspaceLoaded: true,
        recentMessages: [],
        chunkCount: 129,
        indexingProgress: {
          totalChunks: 129,
          indexedChunks: 80
        }
      });
      expect(documentFindFirstMock).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        }
      }));
      expect(documentFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("conversations");
      expect(documentFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("checklistRuns");
      expect(documentFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("rawText");
      expect(queryRawMock).not.toHaveBeenCalled();
    });

    it("uses persisted completed indexing progress without recounting document chunks", async () => {
      const completedAt = new Date("2026-06-18T00:00:00.000Z");
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        fileName: "contract.pdf",
        displayName: "Contract review",
        description: null,
        projectMemberships: [],
        mimeType: "application/pdf",
        sizeBytes: 1024,
        documentType: "CONTRACT",
        status: "EXTRACTED",
        processingRunId: null,
        pageCount: 12,
        failureReason: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: completedAt,
        processingStages: [
          {
            processingRunId: "run_123",
            stage: "READY_FOR_CHECKLIST",
            status: "COMPLETED",
            metrics: null,
            failureReason: null,
            startedAt: completedAt,
            completedAt,
            failedAt: null,
            heartbeatAt: completedAt,
            updatedAt: completedAt
          },
          {
            processingRunId: "run_123",
            stage: "EMBEDDING_INDEXING",
            status: "COMPLETED",
            metrics: {
              chunkCount: 129,
              indexedChunkCount: 129
            },
            failureReason: null,
            startedAt: new Date("2026-06-17T23:59:00.000Z"),
            completedAt,
            failedAt: null,
            heartbeatAt: completedAt,
            updatedAt: new Date("2026-06-17T23:59:30.000Z")
          }
        ],
        extraction: null,
        artifacts: [],
        _count: {
          chunks: 129
        },
        checklistRuns: []
      });
      const queryRawMock = jest.fn();

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          findFirst: documentFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedDocumentWorkspaceSummary("doc_123", "user_123")).resolves.toMatchObject({
        id: "doc_123",
        workspaceLoaded: true,
        chunkCount: 129,
        indexingProgress: {
          totalChunks: 129,
          indexedChunks: 129
        },
        processingState: {
          currentStage: "READY_FOR_CHECKLIST",
          stageStatus: "COMPLETED"
        }
      });
      expect(queryRawMock).not.toHaveBeenCalled();
    });

    it("keeps initial workspace summaries off the raw indexed chunk count fallback", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        fileName: "contract.pdf",
        displayName: "Contract review",
        description: null,
        projectMemberships: [],
        mimeType: "application/pdf",
        sizeBytes: 1024,
        documentType: "CONTRACT",
        status: "EXTRACTED",
        processingRunId: null,
        pageCount: 12,
        failureReason: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-18T00:00:00.000Z"),
        processingStages: [],
        extraction: null,
        artifacts: [],
        _count: {
          chunks: 129
        }
      });
      const queryRawMock = jest.fn();

      getPrismaMock.mockReturnValue({
        $queryRaw: queryRawMock,
        document: {
          findFirst: documentFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedDocumentWorkspaceSummary("doc_123", "user_123")).resolves.toMatchObject({
        id: "doc_123",
        workspaceLoaded: true,
        chunkCount: 129,
        indexingProgress: {
          totalChunks: 129,
          indexedChunks: 129
        }
      });
      expect(queryRawMock).not.toHaveBeenCalled();
    });
  });

  describe("split document detail queries", () => {
    it("loads latest checklist run summary without selecting findings", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({ id: "doc_123" });
      const checklistRunFindFirstMock = jest.fn().mockResolvedValue({
        id: "run_123",
        documentId: "doc_123",
        userId: "user_123",
        status: "COMPLETED",
        failureReason: null,
        totalQuestions: 2,
        completedQuestions: 2,
        verifiedFindingCount: 1,
        missingEvidenceCount: 0,
        citationSupportRate: 0.5,
        averageConfidence: 0.8,
        startedAt: new Date("2026-06-18T00:00:00.000Z"),
        completedAt: new Date("2026-06-18T00:02:00.000Z"),
        failedAt: null,
        createdAt: new Date("2026-06-18T00:00:00.000Z"),
        updatedAt: new Date("2026-06-18T00:02:00.000Z"),
        template: {
          id: "template_123",
          key: "contract_review_standard",
          name: "Contract Review - Standard",
          version: 1
        },
        _count: {
          findings: 2
        }
      });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock
        },
        checklistRun: {
          findFirst: checklistRunFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(getOwnedLatestChecklistRunSummary("doc_123", "user_123")).resolves.toMatchObject({
        documentId: "doc_123",
        run: {
          id: "run_123",
          findingCount: 2
        }
      });
      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        },
        select: {
          id: true
        }
      });
      expect(checklistRunFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("findings");
    });

    it("loads latest checklist workspace with a bounded first findings page", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({ id: "doc_123" });
      const checklistRunFindFirstMock = jest.fn().mockResolvedValue({
        id: "run_123",
        documentId: "doc_123",
        userId: "user_123",
        status: "COMPLETED",
        failureReason: null,
        totalQuestions: 1,
        completedQuestions: 1,
        verifiedFindingCount: 1,
        missingEvidenceCount: 0,
        citationSupportRate: 1,
        averageConfidence: 0.91,
        startedAt: new Date("2026-06-18T00:00:00.000Z"),
        completedAt: new Date("2026-06-18T00:02:00.000Z"),
        failedAt: null,
        createdAt: new Date("2026-06-18T00:00:00.000Z"),
        updatedAt: new Date("2026-06-18T00:02:00.000Z"),
        template: {
          id: "template_123",
          key: "contract_review_standard",
          name: "Contract Review - Standard",
          version: 1
        },
        _count: {
          findings: 1
        }
      });
      const checklistFindingFindManyMock = jest.fn().mockResolvedValue([
        {
          id: "finding_123",
          status: "FOUND",
          executionStatus: "COMPLETED",
          riskLevel: "NONE",
          answer: "Governing law is New York.",
          rationale: null,
          confidence: 0.91,
          citationQuoteVerified: true,
          evidenceMissing: false,
          qualityIssues: [],
          reviewerStatus: "PENDING",
          reviewerNote: null,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: new Date("2026-06-18T00:00:00.000Z"),
          updatedAt: new Date("2026-06-18T00:00:00.000Z"),
          question: {
            id: "question_123",
            key: "governing_law",
            label: "Governing law",
            prompt: "Identify governing law.",
            position: 1
          },
          citations: [
            {
              pageNumber: 4,
              section: "Governing Law",
              chunkPosition: 12
            }
          ],
          _count: {
            citations: 2
          }
        }
      ]);
      const checklistFindingCitationGroupByMock = jest.fn().mockResolvedValue([
        {
          findingId: "finding_123",
          _count: {
            _all: 1
          }
        }
      ]);

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock
        },
        checklistRun: {
          findFirst: checklistRunFindFirstMock
        },
        checklistFinding: {
          findMany: checklistFindingFindManyMock
        },
        checklistFindingCitation: {
          groupBy: checklistFindingCitationGroupByMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        getOwnedLatestChecklistRunWorkspace({
          documentId: "doc_123",
          userId: "user_123",
          take: 50
        })
      ).resolves.toMatchObject({
        documentId: "doc_123",
        run: {
          id: "run_123",
          findingCount: 1
        },
        findings: {
          runId: "run_123",
          findings: [
            {
              id: "finding_123",
              citationCount: 2,
              verifiedCitationCount: 1
            }
          ]
        }
      });
      expect(checklistRunFindFirstMock.mock.calls[0]?.[0].select).not.toHaveProperty("findings");
      expect(checklistFindingFindManyMock.mock.calls[0]?.[0]).toMatchObject({
        where: {
          runId: "run_123",
          documentId: "doc_123"
        },
        take: 51
      });
    });

    it("lists checklist findings with bounded preview citations scoped to the owned document", async () => {
      const checklistRunFindFirstMock = jest.fn().mockResolvedValue({ id: "run_123" });
      const checklistFindingFindManyMock = jest.fn().mockResolvedValue([
        {
          id: "finding_123",
          status: "FOUND",
          executionStatus: "COMPLETED",
          riskLevel: "NONE",
          answer: "Governing law is New York.",
          rationale: null,
          confidence: 0.91,
          citationQuoteVerified: true,
          evidenceMissing: false,
          qualityIssues: [],
          reviewerStatus: "PENDING",
          reviewerNote: null,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: new Date("2026-06-18T00:00:00.000Z"),
          updatedAt: new Date("2026-06-18T00:00:00.000Z"),
          question: {
            id: "question_123",
            key: "governing_law",
            label: "Governing law",
            prompt: "Identify governing law.",
            position: 1
          },
          citations: [
            {
              pageNumber: 4,
              section: "Governing Law",
              chunkPosition: 12
            }
          ],
          _count: {
            citations: 2
          }
        }
      ]);
      const checklistFindingCitationGroupByMock = jest.fn().mockResolvedValue([
        {
          findingId: "finding_123",
          _count: {
            _all: 1
          }
        }
      ]);

      getPrismaMock.mockReturnValue({
        checklistRun: {
          findFirst: checklistRunFindFirstMock
        },
        checklistFinding: {
          findMany: checklistFindingFindManyMock
        },
        checklistFindingCitation: {
          groupBy: checklistFindingCitationGroupByMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listOwnedChecklistRunFindings({
          documentId: "doc_123",
          runId: "run_123",
          userId: "user_123",
          take: 25
        })
      ).resolves.toMatchObject({
        documentId: "doc_123",
        runId: "run_123",
        findings: [
          {
            id: "finding_123",
            citationCount: 2,
            verifiedCitationCount: 1,
            primaryCitation: {
              pageNumber: 4
            }
          }
        ],
        hasMore: false
      });
      expect(checklistRunFindFirstMock).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          id: "run_123",
          documentId: "doc_123",
          userId: "user_123",
          document: {
            archivedAt: null
          }
        }
      }));
      expect(checklistFindingFindManyMock.mock.calls[0]?.[0]).toMatchObject({
        where: {
          runId: "run_123",
          documentId: "doc_123"
        },
        take: 26,
        select: {
          citations: {
            where: {
              documentId: "doc_123"
            },
            take: 1
          },
          _count: {
            select: {
              citations: {
                where: {
                  documentId: "doc_123"
                }
              }
            }
          }
        }
      });
      expect(checklistFindingCitationGroupByMock).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          findingId: {
            in: ["finding_123"]
          },
          documentId: "doc_123",
          verified: true
        }
      }));
    });

    it("loads finding citations only through matching owned document and run scope", async () => {
      const checklistFindingFindFirstMock = jest.fn().mockResolvedValue({
        id: "finding_123",
        citations: [
          {
            id: "citation_123",
            chunkId: "chunk_123",
            citationIndex: 1,
            quotedText: "This Agreement is governed by New York law.",
            pageNumber: 4,
            section: "Governing Law",
            chunkPosition: 12,
            relevanceScore: 0.91,
            verified: true
          }
        ]
      });

      getPrismaMock.mockReturnValue({
        checklistFinding: {
          findFirst: checklistFindingFindFirstMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        getOwnedChecklistFindingCitations({
          documentId: "doc_123",
          findingId: "finding_123",
          userId: "user_123"
        })
      ).resolves.toMatchObject({
        documentId: "doc_123",
        findingId: "finding_123",
        citations: [
          {
            id: "citation_123",
            quotedText: "This Agreement is governed by New York law."
          }
        ]
      });
      expect(checklistFindingFindFirstMock).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          id: "finding_123",
          documentId: "doc_123",
          run: {
            documentId: "doc_123",
            userId: "user_123",
            document: {
              archivedAt: null
            }
          }
        },
        select: {
          id: true,
          citations: expect.objectContaining({
            where: {
              documentId: "doc_123"
            }
          })
        }
      }));
    });
  });

  describe("updateOwnedDocument", () => {
    it("updates only owned active document metadata", async () => {
      const updatedAt = new Date("2026-06-18T01:00:00.000Z");
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123"
      });
      const documentUpdateMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "Renewal review",
        description: "Q2 vendor agreement",
        updatedAt
      });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          update: documentUpdateMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        updateOwnedDocument("doc_123", "user_123", {
          displayName: "Renewal review",
          description: "Q2 vendor agreement"
        })
      ).resolves.toEqual({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "Renewal review",
        description: "Q2 vendor agreement",
        updatedAt
      });

      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        },
        select: {
          id: true,
          userId: true
        }
      });
      expect(documentUpdateMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123"
        },
        data: {
          displayName: "Renewal review",
          description: "Q2 vendor agreement"
        },
        select: {
          id: true,
          userId: true,
          fileName: true,
          displayName: true,
          description: true,
          updatedAt: true
        }
      });
    });
  });

  describe("archiveOwnedDocument", () => {
    it("soft archives only owned active documents", async () => {
      const archivedAt = new Date("2026-06-18T01:00:00.000Z");
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123"
      });
      const documentUpdateMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        archivedAt
      });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          update: documentUpdateMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(archiveOwnedDocument("doc_123", "user_123")).resolves.toEqual({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        archivedAt
      });

      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        },
        select: {
          id: true,
          userId: true
        }
      });
      expect(documentUpdateMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123"
        },
        data: {
          archivedAt: expect.any(Date)
        },
        select: {
          id: true,
          userId: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          storagePath: true,
          archivedAt: true
        }
      });
    });
  });

  describe("markDocumentExtracted", () => {
    it("marks the document extracted and clears stale failure reasons", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const extractionUpsertMock = jest.fn().mockResolvedValue({});
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        status: "EXTRACTED",
        documentType: "CONTRACT",
        description: null,
        rawText: "signed contract text",
        pageCount: 3,
        failureReason: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-17T00:00:00.000Z")
      });
      const transactionMock = jest.fn(
        async (
          callback: (tx: {
            document: { updateMany: typeof documentUpdateManyMock; findUnique: typeof documentFindUniqueMock };
            extraction: { upsert: typeof extractionUpsertMock };
          }) => Promise<unknown>
        ) =>
          callback({
            document: {
              updateMany: documentUpdateManyMock,
              findUnique: documentFindUniqueMock
            },
            extraction: {
              upsert: extractionUpsertMock
            }
          })
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"]
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        markDocumentExtracted({
          documentId: "doc_123",
          processingRunId: "run_123",
          rawText: "signed contract text",
          documentType: "CONTRACT",
          pageCount: 3,
          extraction: {
            fields: { counterparty: "Acme" },
            confidence: 0.9
          }
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "EXTRACTED",
        failureReason: null
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null
        },
        data: {
          status: "EXTRACTED",
          documentType: "CONTRACT",
          failureReason: null,
          rawText: "signed contract text",
          pageCount: 3,
          processingRunId: null
        }
      });
      expect(extractionUpsertMock).toHaveBeenCalledWith({
        where: { documentId: "doc_123" },
        update: {
          type: "CONTRACT",
          fields: { counterparty: "Acme" },
          confidence: 0.9
        },
        create: {
          documentId: "doc_123",
          type: "CONTRACT",
          fields: { counterparty: "Acme" },
          confidence: 0.9
        }
      });
    });

    it("replaces chunks inside the guarded extraction transaction", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const extractionUpsertMock = jest.fn().mockResolvedValue({});
      const replaceChunksMock = jest.fn().mockResolvedValue(undefined);
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        status: "EXTRACTED"
      });
      const tx = {
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        },
        extraction: {
          upsert: extractionUpsertMock
        }
      };
      const transactionMock = jest.fn(
        async (
          callback: (transactionClient: typeof tx) => Promise<unknown>
        ) => callback(tx)
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"]
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        markDocumentExtracted({
          documentId: "doc_123",
          processingRunId: "run_123",
          rawText: "signed contract text",
          documentType: "CONTRACT",
          pageCount: 3,
          extraction: {
            fields: { counterparty: "Acme" },
            confidence: 0.9
          },
          replaceChunks: replaceChunksMock
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "EXTRACTED"
      });

      expect(replaceChunksMock).toHaveBeenCalledWith(tx);
      expect(extractionUpsertMock.mock.invocationCallOrder[0]).toBeLessThan(replaceChunksMock.mock.invocationCallOrder[0] ?? 0);
      expect(replaceChunksMock.mock.invocationCallOrder[0]).toBeLessThan(documentFindUniqueMock.mock.invocationCallOrder[0] ?? 0);
    });

    it("does not replace chunks when the processing run is stale", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 0 });
      const extractionUpsertMock = jest.fn();
      const replaceChunksMock = jest.fn();
      const documentFindUniqueMock = jest.fn();
      const transactionMock = jest.fn(
        async (
          callback: (tx: {
            document: { updateMany: typeof documentUpdateManyMock; findUnique: typeof documentFindUniqueMock };
            extraction: { upsert: typeof extractionUpsertMock };
          }) => Promise<unknown>
        ) =>
          callback({
            document: {
              updateMany: documentUpdateManyMock,
              findUnique: documentFindUniqueMock
            },
            extraction: {
              upsert: extractionUpsertMock
            }
          })
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"]
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        markDocumentExtracted({
          documentId: "doc_123",
          processingRunId: "stale_run",
          rawText: "signed contract text",
          documentType: "CONTRACT",
          pageCount: 3,
          extraction: {
            fields: { counterparty: "Acme" },
            confidence: 0.9
          },
          replaceChunks: replaceChunksMock
        })
      ).resolves.toBeNull();

      expect(extractionUpsertMock).not.toHaveBeenCalled();
      expect(replaceChunksMock).not.toHaveBeenCalled();
      expect(documentFindUniqueMock).not.toHaveBeenCalled();
    });
  });

  describe("saveDocumentProcessingText", () => {
    it("saves OCR output and chunks only for the active processing run", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const replaceChunksMock = jest.fn().mockResolvedValue(undefined);
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        status: "PROCESSING",
        rawText: "signed contract text",
        pageCount: 3
      });
      const tx = {
        document: {
          updateMany: documentUpdateManyMock
        }
      };
      const transactionMock = jest.fn(async (callback: (transactionClient: typeof tx) => Promise<unknown>) => callback(tx));

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"],
        document: {
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        saveDocumentProcessingText({
          documentId: "doc_123",
          processingRunId: "run_123",
          rawText: "signed contract text",
          pageCount: 3,
          expectedChunkCount: 2,
          replaceChunks: replaceChunksMock
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "PROCESSING"
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null
        },
        data: {
          failureReason: null,
          rawText: "signed contract text",
          pageCount: 3
        }
      });
      expect(replaceChunksMock).toHaveBeenCalledWith(tx);
      expect(transactionMock).toHaveBeenCalledWith(expect.any(Function), DOCUMENT_TEXT_SAVE_TRANSACTION_OPTIONS);
      expect(documentFindUniqueMock).toHaveBeenCalledWith({
        where: { id: "doc_123" }
      });
    });

    it("recovers committed OCR output and chunks after an ambiguous transaction timeout", async () => {
      const committedDocument = {
        id: "doc_123",
        status: "PROCESSING",
        rawText: "signed contract text",
        pageCount: 3,
        processingRunId: "run_123"
      };
      const transactionError = Object.assign(new Error("Transaction already closed."), {
        code: "P2028"
      });
      const documentFindFirstMock = jest.fn().mockResolvedValue(committedDocument);
      const documentChunkCountMock = jest.fn().mockResolvedValue(2);
      const transactionMock = jest.fn().mockRejectedValue(transactionError);
      const replaceChunksMock = jest.fn();

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"],
        document: {
          findFirst: documentFindFirstMock
        },
        documentChunk: {
          count: documentChunkCountMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        saveDocumentProcessingText({
          documentId: "doc_123",
          processingRunId: "run_123",
          rawText: "signed contract text",
          pageCount: 3,
          expectedChunkCount: 2,
          replaceChunks: replaceChunksMock
        })
      ).resolves.toBe(committedDocument);

      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null,
          rawText: "signed contract text",
          pageCount: 3
        }
      });
      expect(documentChunkCountMock).toHaveBeenCalledWith({
        where: {
          documentId: "doc_123"
        }
      });
    });
  });

  describe("saveDocumentProcessingExtraction", () => {
    it("saves detected document type only for the active processing run", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        status: "PROCESSING",
        documentType: "CONTRACT"
      });

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        saveDocumentProcessingDocumentType({
          documentId: "doc_123",
          processingRunId: "run_123",
          documentType: "CONTRACT"
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "PROCESSING",
        documentType: "CONTRACT"
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null
        },
        data: {
          documentType: "CONTRACT",
          failureReason: null
        }
      });
      expect(documentFindUniqueMock).toHaveBeenCalledWith({
        where: { id: "doc_123" }
      });
    });

    it("does not save detected document type for stale processing runs", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 0 });
      const documentFindUniqueMock = jest.fn();

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        saveDocumentProcessingDocumentType({
          documentId: "doc_123",
          processingRunId: "stale_run",
          documentType: "CONTRACT"
        })
      ).resolves.toBeNull();

      expect(documentFindUniqueMock).not.toHaveBeenCalled();
    });

    it("saves structured extraction only for the active processing run", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const extractionUpsertMock = jest.fn().mockResolvedValue({});
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        status: "PROCESSING",
        documentType: "CONTRACT"
      });
      const tx = {
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        },
        extraction: {
          upsert: extractionUpsertMock
        }
      };
      const transactionMock = jest.fn(async (callback: (transactionClient: typeof tx) => Promise<unknown>) => callback(tx));

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"]
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        saveDocumentProcessingExtraction({
          documentId: "doc_123",
          processingRunId: "run_123",
          documentType: "CONTRACT",
          extraction: {
            fields: { counterparty: "Acme" },
            confidence: 0.9
          }
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "PROCESSING"
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null
        },
        data: {
          documentType: "CONTRACT",
          failureReason: null
        }
      });
      expect(extractionUpsertMock).toHaveBeenCalledWith({
        where: { documentId: "doc_123" },
        update: {
          type: "CONTRACT",
          fields: { counterparty: "Acme" },
          confidence: 0.9
        },
        create: {
          documentId: "doc_123",
          type: "CONTRACT",
          fields: { counterparty: "Acme" },
          confidence: 0.9
        }
      });
    });

    it("saves metadata extraction while checklist readiness is being finalized", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const extractionUpsertMock = jest.fn().mockResolvedValue({});
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        status: "EXTRACTED",
        documentType: "INVOICE"
      });
      const tx = {
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        },
        extraction: {
          upsert: extractionUpsertMock
        }
      };
      const transactionMock = jest.fn(async (callback: (transactionClient: typeof tx) => Promise<unknown>) => callback(tx));

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock as unknown as ReturnType<typeof getPrisma>["$transaction"]
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        saveDocumentMetadataExtraction({
          documentId: "doc_123",
          userId: "user_123",
          processingRunId: "run_123",
          documentType: "INVOICE",
          extraction: {
            fields: { invoiceNumber: "INV-100" },
            confidence: 0.88
          }
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "EXTRACTED",
        documentType: "INVOICE"
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null,
          OR: [
            {
              status: "PROCESSING",
              processingRunId: "run_123"
            },
            {
              status: "EXTRACTED",
              processingStages: {
                some: {
                  processingRunId: "run_123",
                  stage: "READY_FOR_CHECKLIST",
                  status: { in: ["RUNNING", "COMPLETED"] }
                }
              }
            }
          ]
        },
        data: {
          documentType: "INVOICE",
          failureReason: null
        }
      });
      expect(extractionUpsertMock).toHaveBeenCalledWith({
        where: { documentId: "doc_123" },
        update: {
          type: "INVOICE",
          fields: { invoiceNumber: "INV-100" },
          confidence: 0.88
        },
        create: {
          documentId: "doc_123",
          type: "INVOICE",
          fields: { invoiceNumber: "INV-100" },
          confidence: 0.88
        }
      });
    });
  });

  describe("claimDocumentForProcessing", () => {
    it("claims pending documents with an atomic status filter and run id", async () => {
      const pendingDocument = {
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PENDING",
        documentType: "UNKNOWN",
        description: null,
        rawText: null,
        pageCount: null,
        failureReason: null,
        processingRunId: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-17T00:00:00.000Z")
      };
      const documentFindFirstMock = jest.fn().mockResolvedValueOnce(pendingDocument).mockResolvedValueOnce({
        ...pendingDocument,
        status: "PROCESSING",
        processingRunId: "run_123"
      });
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      const claim = await claimDocumentForProcessing({
        documentId: "doc_123",
        userId: "user_123"
      });

      expect(claim).toMatchObject({
        previousStatus: "PENDING",
        document: {
          id: "doc_123",
          status: "PROCESSING"
        }
      });
      expect(claim?.processingRunId).toEqual(expect.any(String));
      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null,
          status: { in: ["PENDING", "FAILED"] }
        },
        data: {
          status: "PROCESSING",
          failureReason: null,
          processingRunId: expect.any(String)
        }
      });
      expect(documentFindFirstMock).toHaveBeenLastCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          status: "PROCESSING",
          processingRunId: expect.any(String),
          archivedAt: null
        }
      });
    });

    it("returns the durable queued stage start time when claiming an explicit queued run", async () => {
      const queuedAt = new Date("2026-06-21T11:59:58.000Z");
      const pendingDocument = {
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PENDING",
        documentType: "UNKNOWN",
        description: null,
        rawText: null,
        pageCount: null,
        failureReason: null,
        processingRunId: null,
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date("2026-06-17T00:00:00.000Z"),
        processingStages: [
          {
            processingRunId: "run_123",
            stage: "QUEUED" as const,
            status: "RUNNING" as const,
            metrics: null,
            failureReason: null,
            startedAt: queuedAt,
            completedAt: null,
            failedAt: null,
            heartbeatAt: queuedAt,
            updatedAt: queuedAt
          }
        ]
      };
      const documentFindFirstMock = jest.fn().mockResolvedValueOnce(pendingDocument).mockResolvedValueOnce({
        ...pendingDocument,
        status: "PROCESSING",
        processingRunId: "run_123"
      });
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      const claim = await claimDocumentForProcessing({
        documentId: "doc_123",
        userId: "user_123",
        processingRunId: "run_123"
      });

      expect(claim?.processingRunId).toBe("run_123");
      expect(claim?.queueStartedAt).toBe(queuedAt);
      expect(claim?.workerClaimedAt).toBeInstanceOf(Date);
    });

    it("returns null when another worker already claimed the document", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        status: "PENDING"
      });
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 0 });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        claimDocumentForProcessing({
          documentId: "doc_123",
          userId: "user_123"
        })
      ).resolves.toBeNull();
    });

    it("does not claim archived documents for processing", async () => {
      const documentFindFirstMock = jest.fn().mockResolvedValue(null);
      const documentUpdateManyMock = jest.fn();

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        claimDocumentForProcessing({
          documentId: "doc_123",
          userId: "user_123"
        })
      ).resolves.toBeNull();
      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        },
        include: expect.any(Object)
      });
      expect(documentUpdateManyMock).not.toHaveBeenCalled();
    });

    it("claims stale processing runs with the active run id guard", async () => {
      const now = new Date("2026-06-21T12:00:00.000Z").getTime();
      const dateNowSpy = jest.spyOn(Date, "now").mockReturnValue(now);
      const staleProcessingDocument = {
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PROCESSING",
        documentType: "UNKNOWN",
        description: null,
        rawText: "saved text",
        pageCount: 3,
        failureReason: null,
        processingRunId: "stale_run",
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date(now - STALE_PROCESSING_RUN_MS - 1_000)
      };
      const documentFindFirstMock = jest.fn().mockResolvedValueOnce(staleProcessingDocument).mockResolvedValueOnce({
        ...staleProcessingDocument,
        processingRunId: "new_run",
        updatedAt: new Date("2026-06-21T12:00:00.000Z")
      });
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      try {
        const claim = await claimDocumentForProcessing({
          documentId: "doc_123",
          userId: "user_123"
        });

        expect(claim).toMatchObject({
          previousStatus: "PROCESSING",
          queueStartedAt: null,
          document: {
            id: "doc_123",
            status: "PROCESSING"
          }
        });
        expect(documentUpdateManyMock).toHaveBeenCalledWith({
          where: {
            id: "doc_123",
            userId: "user_123",
            archivedAt: null,
            status: "PROCESSING",
            processingRunId: "stale_run",
            updatedAt: { lt: new Date(now - STALE_PROCESSING_RUN_MS) }
          },
          data: {
            status: "PROCESSING",
            failureReason: null,
            processingRunId: expect.any(String)
          }
        });
      } finally {
        dateNowSpy.mockRestore();
      }
    });

    it("claims processing runs by stale active stage heartbeat when the document row was touched recently", async () => {
      const now = new Date("2026-06-21T12:00:00.000Z").getTime();
      const dateNowSpy = jest.spyOn(Date, "now").mockReturnValue(now);
      const staleStageUpdatedAt = new Date(now - STALE_PROCESSING_RUN_MS - 1_000);
      const staleProcessingDocument = {
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        displayName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        status: "PROCESSING",
        documentType: "UNKNOWN",
        description: null,
        rawText: "saved text",
        pageCount: 3,
        failureReason: null,
        processingRunId: "stale_run",
        createdAt: new Date("2026-06-17T00:00:00.000Z"),
        updatedAt: new Date(now - 1_000),
        processingStages: [
          {
            processingRunId: "stale_run",
            stage: "EMBEDDING_INDEXING" as const,
            status: "RUNNING" as const,
            metrics: null,
            failureReason: null,
            startedAt: staleStageUpdatedAt,
            completedAt: null,
            failedAt: null,
            heartbeatAt: staleStageUpdatedAt,
            updatedAt: staleStageUpdatedAt
          }
        ]
      };
      const documentFindFirstMock = jest.fn().mockResolvedValueOnce(staleProcessingDocument).mockResolvedValueOnce({
        ...staleProcessingDocument,
        processingRunId: "new_run",
        updatedAt: new Date("2026-06-21T12:00:00.000Z")
      });
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      try {
        await expect(claimDocumentForProcessing({
          documentId: "doc_123",
          userId: "user_123"
        })).resolves.toMatchObject({
          previousStatus: "PROCESSING"
        });

        expect(documentUpdateManyMock).toHaveBeenCalledWith({
          where: {
            id: "doc_123",
            userId: "user_123",
            archivedAt: null,
            status: "PROCESSING",
            processingRunId: "stale_run",
            processingStages: {
              some: {
                processingRunId: "stale_run",
                stage: "EMBEDDING_INDEXING",
                status: "RUNNING",
                OR: [
                  { heartbeatAt: { lt: new Date(now - STALE_PROCESSING_RUN_MS) } },
                  {
                    heartbeatAt: null,
                    updatedAt: { lt: new Date(now - STALE_PROCESSING_RUN_MS) }
                  }
                ]
              }
            }
          },
          data: {
            status: "PROCESSING",
            failureReason: null,
            processingRunId: expect.any(String)
          }
        });
      } finally {
        dateNowSpy.mockRestore();
      }
    });

    it("does not claim fresh processing runs", async () => {
      const now = new Date("2026-06-21T12:00:00.000Z").getTime();
      const dateNowSpy = jest.spyOn(Date, "now").mockReturnValue(now);
      const documentUpdateManyMock = jest.fn();
      const documentFindFirstMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        status: "PROCESSING",
        processingRunId: "active_run",
        updatedAt: new Date(now - STALE_PROCESSING_RUN_MS + 1_000)
      });

      getPrismaMock.mockReturnValue({
        document: {
          findFirst: documentFindFirstMock,
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      try {
        await expect(
          claimDocumentForProcessing({
            documentId: "doc_123",
            userId: "user_123"
          })
        ).resolves.toBeNull();
        expect(documentUpdateManyMock).not.toHaveBeenCalled();
      } finally {
        dateNowSpy.mockRestore();
      }
    });
  });

  describe("processing recovery", () => {
    it("lists uploaded pending documents and stale processing documents in a bounded batch", async () => {
      const now = new Date("2026-06-21T12:00:00.000Z");
      const documentFindManyMock = jest.fn().mockResolvedValue([
        {
          id: "doc_pending",
          userId: "user_123",
          status: "PENDING",
          processingRunId: null,
          updatedAt: new Date("2026-06-21T11:59:00.000Z"),
          processingStages: []
        },
        {
          id: "doc_stale",
          userId: "user_123",
          status: "PROCESSING",
          processingRunId: "run_stale",
          updatedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 1_000),
          processingStages: []
        },
        {
          id: "doc_queued_fresh",
          userId: "user_123",
          status: "PENDING",
          processingRunId: null,
          updatedAt: new Date(now.getTime() - 1_000),
          processingStages: [
            {
              processingRunId: "run_queued",
              stage: "QUEUED" as const,
              status: "RUNNING" as const,
              metrics: null,
              failureReason: null,
              startedAt: new Date(now.getTime() - 1_000),
              completedAt: null,
              failedAt: null,
              heartbeatAt: new Date(now.getTime() - 1_000),
              updatedAt: new Date(now.getTime() - 1_000)
            }
          ]
        },
        {
          id: "doc_stage_fresh",
          userId: "user_123",
          status: "PROCESSING",
          processingRunId: "run_stage_fresh",
          updatedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 60_000),
          processingStages: [
            {
              processingRunId: "run_stage_fresh",
              stage: "TEXT_EXTRACTION" as const,
              status: "RUNNING" as const,
              metrics: null,
              failureReason: null,
              startedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 60_000),
              completedAt: null,
              failedAt: null,
              heartbeatAt: new Date(now.getTime() - 1_000),
              updatedAt: new Date(now.getTime() - 1_000)
            }
          ]
        },
        {
          id: "doc_stage_stale",
          userId: "user_123",
          status: "PROCESSING",
          processingRunId: "run_stage_stale",
          updatedAt: new Date(now.getTime() - 1_000),
          processingStages: [
            {
              processingRunId: "run_stage_stale",
              stage: "EMBEDDING_INDEXING" as const,
              status: "RUNNING" as const,
              metrics: null,
              failureReason: null,
              startedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 60_000),
              completedAt: null,
              failedAt: null,
              heartbeatAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 1_000),
              updatedAt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS - 1_000)
            }
          ]
        }
      ]);

      getPrismaMock.mockReturnValue({
        document: {
          findMany: documentFindManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(listRecoverableDocumentProcessingRuns(50, now)).resolves.toHaveLength(3);
      expect(documentFindManyMock).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          archivedAt: null,
          storagePath: { not: "pending" },
          OR: [
            { status: "PENDING" },
            expect.objectContaining({
              status: "PROCESSING",
              processingRunId: { not: null },
              OR: expect.arrayContaining([
                { updatedAt: { lt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS) } },
                {
                  processingStages: {
                    some: {
                      status: { in: ["PENDING", "RUNNING", "FAILED"] },
                      OR: [
                        { heartbeatAt: { lt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS) } },
                        {
                          heartbeatAt: null,
                          updatedAt: { lt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS) }
                        }
                      ]
                    }
                  }
                }
              ])
            }),
            {
              status: "EXTRACTED",
              processingStages: {
                some: {
                  stage: "METADATA_EXTRACTION",
                  status: { in: ["PENDING", "RUNNING"] },
                  OR: [
                    { heartbeatAt: { lt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS) } },
                    {
                      heartbeatAt: null,
                      updatedAt: { lt: new Date(now.getTime() - STALE_PROCESSING_RUN_MS) }
                    }
                  ]
                }
              }
            }
          ]
        }),
        select: expect.objectContaining({
          id: true,
          userId: true,
          status: true,
          processingRunId: true,
          updatedAt: true,
          processingStages: expect.objectContaining({
            take: 12
          })
        }),
        orderBy: [
          { updatedAt: "asc" },
          { createdAt: "asc" }
        ],
        take: 40
      }));
    });

    it("touches only the active processing run", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        touchProcessingRun({
          documentId: "doc_123",
          processingRunId: "run_123"
        })
      ).resolves.toBe(true);
      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null
        },
        data: {
          updatedAt: expect.any(Date)
        }
      });
    });
  });

  describe("markProcessingRunFailed", () => {
    it("only fails the active processing run", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        status: "FAILED",
        failureReason: "OCR failed.",
        processingRunId: null
      });

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        markProcessingRunFailed({
          documentId: "doc_123",
          processingRunId: "run_123",
          failureReason: "OCR failed."
        })
      ).resolves.toMatchObject({
        id: "doc_123",
        status: "FAILED",
        failureReason: "OCR failed."
      });

      expect(documentUpdateManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          status: "PROCESSING",
          processingRunId: "run_123",
          archivedAt: null
        },
        data: {
          status: "FAILED",
          failureReason: "OCR failed.",
          processingRunId: null
        }
      });
    });

    it("does not overwrite a document completed by a different run", async () => {
      const documentUpdateManyMock = jest.fn().mockResolvedValue({ count: 0 });
      const documentFindUniqueMock = jest.fn();

      getPrismaMock.mockReturnValue({
        document: {
          updateMany: documentUpdateManyMock,
          findUnique: documentFindUniqueMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        markProcessingRunFailed({
          documentId: "doc_123",
          processingRunId: "stale_run",
          failureReason: "OCR failed."
        })
      ).resolves.toBeNull();

      expect(documentFindUniqueMock).not.toHaveBeenCalled();
    });
  });

  describe("deleteOwnedDocument", () => {
    it("checks ownership and creates cleanup intent before deleting the database row", async () => {
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf"
      });
      const storageCleanupTaskCreateMock = jest.fn().mockResolvedValue({ id: "cleanup_123" });
      const documentDeleteManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const transactionMock = jest.fn(async (callback: (tx: {
        document: { findUnique: typeof documentFindUniqueMock; deleteMany: typeof documentDeleteManyMock };
        storageCleanupTask: { create: typeof storageCleanupTaskCreateMock };
      }) => Promise<unknown>) =>
        callback({
          document: {
            findUnique: documentFindUniqueMock,
            deleteMany: documentDeleteManyMock
          },
          storageCleanupTask: {
            create: storageCleanupTaskCreateMock
          }
        })
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(deleteOwnedDocument("doc_123", "user_123")).resolves.toEqual({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf",
        storageCleanupTaskId: "cleanup_123"
      });

      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(documentFindUniqueMock).toHaveBeenCalledWith({
        where: { id: "doc_123" },
        select: {
          id: true,
          userId: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          storagePath: true
        }
      });
      expect(documentDeleteManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123"
        }
      });
      expect(storageCleanupTaskCreateMock).toHaveBeenCalledWith({
        data: {
          userId: "user_123",
          documentId: "doc_123",
          storagePath: "user_123/doc_123/contract.pdf"
        },
        select: {
          id: true
        }
      });
      expect(storageCleanupTaskCreateMock.mock.invocationCallOrder[0]).toBeLessThan(documentDeleteManyMock.mock.invocationCallOrder[0]);
    });

    it("does not delete documents owned by another user", async () => {
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_456",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_456/doc_123/contract.pdf"
      });
      const storageCleanupTaskCreateMock = jest.fn();
      const documentDeleteManyMock = jest.fn();
      const transactionMock = jest.fn(async (callback: (tx: {
        document: { findUnique: typeof documentFindUniqueMock; deleteMany: typeof documentDeleteManyMock };
        storageCleanupTask: { create: typeof storageCleanupTaskCreateMock };
      }) => Promise<unknown>) =>
        callback({
          document: {
            findUnique: documentFindUniqueMock,
            deleteMany: documentDeleteManyMock
          },
          storageCleanupTask: {
            create: storageCleanupTaskCreateMock
          }
        })
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(deleteOwnedDocument("doc_123", "user_123")).rejects.toThrow(AppError);

      expect(documentDeleteManyMock).not.toHaveBeenCalled();
      expect(storageCleanupTaskCreateMock).not.toHaveBeenCalled();
    });

    it("rejects when the owned row changes before the guarded delete", async () => {
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "user_123/doc_123/contract.pdf"
      });
      const storageCleanupTaskCreateMock = jest.fn().mockResolvedValue({ id: "cleanup_123" });
      const documentDeleteManyMock = jest.fn().mockResolvedValue({ count: 0 });
      const transactionMock = jest.fn(async (callback: (tx: {
        document: { findUnique: typeof documentFindUniqueMock; deleteMany: typeof documentDeleteManyMock };
        storageCleanupTask: { create: typeof storageCleanupTaskCreateMock };
      }) => Promise<unknown>) =>
        callback({
          document: {
            findUnique: documentFindUniqueMock,
            deleteMany: documentDeleteManyMock
          },
          storageCleanupTask: {
            create: storageCleanupTaskCreateMock
          }
        })
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(deleteOwnedDocument("doc_123", "user_123")).rejects.toMatchObject({
        code: "CONFLICT",
        status: 409
      } satisfies Partial<AppError>);
    });

    it("does not create cleanup intent for placeholder storage paths", async () => {
      const documentFindUniqueMock = jest.fn().mockResolvedValue({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "pending"
      });
      const storageCleanupTaskCreateMock = jest.fn();
      const documentDeleteManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const transactionMock = jest.fn(async (callback: (tx: {
        document: { findUnique: typeof documentFindUniqueMock; deleteMany: typeof documentDeleteManyMock };
        storageCleanupTask: { create: typeof storageCleanupTaskCreateMock };
      }) => Promise<unknown>) =>
        callback({
          document: {
            findUnique: documentFindUniqueMock,
            deleteMany: documentDeleteManyMock
          },
          storageCleanupTask: {
            create: storageCleanupTaskCreateMock
          }
        })
      );

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(deleteOwnedDocument("doc_123", "user_123")).resolves.toEqual({
        id: "doc_123",
        userId: "user_123",
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 8,
        storagePath: "pending",
        storageCleanupTaskId: null
      });

      expect(storageCleanupTaskCreateMock).not.toHaveBeenCalled();
      expect(documentDeleteManyMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123"
        }
      });
    });
  });
});
