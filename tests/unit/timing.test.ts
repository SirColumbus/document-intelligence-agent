import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPrisma } from "@/lib/server/prisma";
import {
  completeWorkflowPhaseTiming,
  elapsedMs,
  failWorkflowPhaseTiming,
  listWorkflowPhaseTimingsForUser,
  startTiming,
  startWorkflowPhaseTiming,
  timeAsync
} from "@/lib/timing";

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;
const workflowPhaseTimingMigrationSql = readFileSync(
  join(process.cwd(), "prisma/migrations/20260702143000_add_workflow_phase_timings/migration.sql"),
  "utf8"
);

describe("timing helpers", () => {
  beforeEach(() => {
    getPrismaMock.mockReset();
  });

  it("measures elapsed milliseconds without returning negative durations", () => {
    const nowSpy = jest.spyOn(Date, "now");
    nowSpy
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(95)
      .mockReturnValueOnce(140);

    try {
      const mark = startTiming();

      expect(elapsedMs(mark)).toBe(0);
      expect(elapsedMs(mark)).toBe(40);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("returns an async task result with its duration", async () => {
    const nowSpy = jest.spyOn(Date, "now");
    nowSpy
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(1_125);

    try {
      await expect(timeAsync(async () => "done")).resolves.toEqual({
        result: "done",
        durationMs: 125
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("creates a workflow phase timing event successfully", async () => {
    const createMock = jest.fn().mockResolvedValue({ id: "timing_123" });
    getPrismaMock.mockReturnValue({
      workflowPhaseTiming: {
        create: createMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      startWorkflowPhaseTiming({
        userId: "user_123",
        documentId: "doc_123",
        processingRunId: "run_123",
        phaseType: "DOCUMENT_PROCESSING",
        phaseName: "TEXT_EXTRACTION",
        inputCount: 1,
        provider: "textract",
        now: new Date("2026-07-02T12:00:00.000Z")
      })
    ).resolves.toEqual({ id: "timing_123" });

    expect(createMock).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user_123",
        documentId: "doc_123",
        processingRunId: "run_123",
        phaseType: "DOCUMENT_PROCESSING",
        phaseName: "TEXT_EXTRACTION",
        status: "RUNNING",
        inputCount: 1,
        provider: "textract",
        startedAt: new Date("2026-07-02T12:00:00.000Z")
      })
    });
  });

  it("completes a workflow phase timing event with duration", async () => {
    const upsertMock = jest.fn().mockResolvedValue({ id: "timing_123", status: "COMPLETED" });
    getPrismaMock.mockReturnValue({
      workflowPhaseTiming: {
        upsert: upsertMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      completeWorkflowPhaseTiming({
        userId: "user_123",
        documentId: "doc_123",
        checklistRunId: "checklist_run_123",
        phaseType: "CHECKLIST_RUN",
        phaseName: "run_document_checklist",
        dedupeKey: "checklist_run_123:run_document_checklist",
        startedAt: new Date("2026-07-02T12:00:00.000Z"),
        now: new Date("2026-07-02T12:00:01.250Z"),
        findingCount: 3,
        citationCount: 5
      })
    ).resolves.toEqual({ id: "timing_123", status: "COMPLETED" });

    expect(upsertMock).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        userId_dedupeKey: {
          userId: "user_123",
          dedupeKey: "checklist_run_123:run_document_checklist"
        }
      },
      update: expect.objectContaining({
        status: "COMPLETED",
        durationMs: 1250,
        findingCount: 3,
        citationCount: 5,
        completedAt: new Date("2026-07-02T12:00:01.250Z"),
        failedAt: null
      })
    }));
  });

  it("fails a workflow phase timing event without leaking sensitive error content", async () => {
    const upsertMock = jest.fn().mockResolvedValue({ id: "timing_123", status: "FAILED" });
    getPrismaMock.mockReturnValue({
      workflowPhaseTiming: {
        upsert: upsertMock
      }
    } as unknown as ReturnType<typeof getPrisma>);
    const providerError = new Error("raw prompt text and document contents must not be stored");
    Object.defineProperty(providerError, "code", {
      value: "MODEL_TIMEOUT",
      enumerable: true
    });

    await expect(
      failWorkflowPhaseTiming({
        userId: "user_123",
        projectId: "project_123",
        projectRunId: "project_run_123",
        projectRunDocumentId: "project_run_document_123",
        questionId: "question_123",
        phaseType: "CHECKLIST_QUESTION",
        phaseName: "model_evaluation",
        dedupeKey: "project_run_document_123:question_123:model_evaluation",
        startedAt: new Date("2026-07-02T12:00:00.000Z"),
        now: new Date("2026-07-02T12:00:00.500Z"),
        error: providerError
      })
    ).resolves.toEqual({ id: "timing_123", status: "FAILED" });

    const serializedCall = JSON.stringify(upsertMock.mock.calls[0]?.[0]);
    expect(serializedCall).toContain("Error");
    expect(serializedCall).toContain("MODEL_TIMEOUT");
    expect(serializedCall).not.toContain("raw prompt text");
    expect(serializedCall).not.toContain("document contents");
  });

  it("uses owner-scoped idempotent create behavior when a dedupe key is supplied", async () => {
    const existingTiming = {
      id: "timing_123",
      status: "COMPLETED"
    };
    const duplicateError = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      clientVersion: "5.22.0"
    });
    Object.setPrototypeOf(duplicateError, Error.prototype);
    const createMock = jest.fn().mockRejectedValue(duplicateError);
    const findUniqueMock = jest.fn().mockResolvedValue(existingTiming);
    getPrismaMock.mockReturnValue({
      workflowPhaseTiming: {
        create: createMock,
        findUnique: findUniqueMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(startWorkflowPhaseTiming({
      userId: "user_123",
      projectId: "project_123",
      projectRunId: "project_run_123",
      phaseType: "PROJECT_CHECKLIST_RUN",
      phaseName: "project_run",
      dedupeKey: "project_run_123:project_run"
    })).resolves.toEqual(existingTiming);

    expect(createMock).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "user_123",
        dedupeKey: "project_run_123:project_run",
        status: "RUNNING"
      })
    }));
    expect(findUniqueMock).toHaveBeenCalledWith({
      where: {
        userId_dedupeKey: {
          userId: "user_123",
          dedupeKey: "project_run_123:project_run"
        }
      }
    });
  });

  it("queries workflow phase timings with owner and scope filters", async () => {
    const findManyMock = jest.fn().mockResolvedValue([]);
    getPrismaMock.mockReturnValue({
      workflowPhaseTiming: {
        findMany: findManyMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await expect(
      listWorkflowPhaseTimingsForUser({
        userId: "user_123",
        documentId: "doc_123",
        processingRunId: "run_123",
        phaseTypes: ["DOCUMENT_PROCESSING"],
        statuses: ["COMPLETED"],
        take: 25
      })
    ).resolves.toEqual([]);

    expect(findManyMock).toHaveBeenCalledWith({
      where: {
        userId: "user_123",
        documentId: "doc_123",
        processingRunId: "run_123",
        phaseType: {
          in: ["DOCUMENT_PROCESSING"]
        },
        status: {
          in: ["COMPLETED"]
        }
      },
      orderBy: [
        { startedAt: "desc" },
        { id: "desc" }
      ],
      take: 25
    });
  });

  it("uses owner-scoped dedupe keys when completing and failing timing rows", async () => {
    const upsertMock = jest.fn()
      .mockResolvedValueOnce({ id: "timing_complete", status: "COMPLETED" })
      .mockResolvedValueOnce({ id: "timing_fail", status: "FAILED" });
    getPrismaMock.mockReturnValue({
      workflowPhaseTiming: {
        upsert: upsertMock
      }
    } as unknown as ReturnType<typeof getPrisma>);

    await completeWorkflowPhaseTiming({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: "TEXT_EXTRACTION",
      dedupeKey: "doc_123:run_123:TEXT_EXTRACTION"
    });
    await failWorkflowPhaseTiming({
      userId: "user_123",
      documentId: "doc_123",
      processingRunId: "run_123",
      phaseType: "DOCUMENT_PROCESSING",
      phaseName: "TEXT_EXTRACTION",
      dedupeKey: "doc_123:run_123:TEXT_EXTRACTION",
      errorCode: "TIMEOUT"
    });

    expect(upsertMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: {
        userId_dedupeKey: {
          userId: "user_123",
          dedupeKey: "doc_123:run_123:TEXT_EXTRACTION"
        }
      }
    }));
    expect(upsertMock.mock.calls[0]?.[0].update).not.toHaveProperty("userId");
    expect(upsertMock.mock.calls[0]?.[0].update).not.toHaveProperty("documentId");
    expect(upsertMock.mock.calls[0]?.[0].update).not.toHaveProperty("phaseType");
    expect(upsertMock.mock.calls[0]?.[0].update).not.toHaveProperty("phaseName");
    expect(upsertMock).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: {
        userId_dedupeKey: {
          userId: "user_123",
          dedupeKey: "doc_123:run_123:TEXT_EXTRACTION"
        }
      }
    }));
  });

  it("keeps workflow phase timing migration owner-scoped and database-validated", () => {
    expect(workflowPhaseTimingMigrationSql).toContain('ON "WorkflowPhaseTiming"("userId", "dedupeKey")');
    expect(workflowPhaseTimingMigrationSql).not.toContain('ON "WorkflowPhaseTiming"("dedupeKey")');
    expect(workflowPhaseTimingMigrationSql).toContain("assert_workflow_phase_timing_scope");
    expect(workflowPhaseTimingMigrationSql).toContain('d."userId" = p_user_id');
    expect(workflowPhaseTimingMigrationSql).toContain('cr."userId" = p_user_id');
    expect(workflowPhaseTimingMigrationSql).toContain('pcr."userId" = p_user_id');
    expect(workflowPhaseTimingMigrationSql).toContain('pcrd."userId" = p_user_id');
    expect(workflowPhaseTimingMigrationSql).toContain('pcr."userId" = p_user_id');
    expect(workflowPhaseTimingMigrationSql).toContain('CREATE CONSTRAINT TRIGGER "WorkflowPhaseTiming_scope_check"');
  });
});
