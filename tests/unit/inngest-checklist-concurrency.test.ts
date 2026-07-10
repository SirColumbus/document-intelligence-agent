import {
  ANTHROPIC_CHECKLIST_WORKER_CONCURRENCY_KEY,
  GLOBAL_ANTHROPIC_CHECKLIST_WORKERS,
  PER_USER_ACTIVE_CHECKLIST_DOCUMENTS,
  USER_CHECKLIST_RUN_DOCUMENT_CONCURRENCY_KEY
} from "@/lib/services/processing/checklist-concurrency-policy";

const mockCreateFunction = jest.fn((options: unknown, trigger: unknown, handler: unknown) => ({
  options,
  trigger,
  handler
}));

jest.mock("@/inngest/client", () => ({
  inngest: {
    createFunction: mockCreateFunction
  }
}));

jest.mock("@/lib/services/checklist-service", () => ({
  runProjectChecklistDocument: jest.fn()
}));

jest.mock("@/lib/services/processing/checklist-queue-service", () => ({
  enqueueProjectChecklistRun: jest.fn()
}));

describe("project checklist Inngest concurrency", () => {
  beforeEach(() => {
    jest.resetModules();
    mockCreateFunction.mockClear();
  });

  it("registers only Inngest-supported global and per-user gates for project document workers", async () => {
    await import("@/inngest/functions/run-project-checklist-document");

    expect(mockCreateFunction).toHaveBeenCalledTimes(1);
    expect(mockCreateFunction).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "run-project-checklist-document",
        concurrency: [
          {
            limit: GLOBAL_ANTHROPIC_CHECKLIST_WORKERS,
            key: ANTHROPIC_CHECKLIST_WORKER_CONCURRENCY_KEY,
            scope: "env"
          },
          {
            limit: PER_USER_ACTIVE_CHECKLIST_DOCUMENTS,
            key: USER_CHECKLIST_RUN_DOCUMENT_CONCURRENCY_KEY,
            scope: "env"
          }
        ]
      }),
      { event: "checklist/project-document-run.requested" },
      expect.any(Function)
    );
  });
});
