import { inngest } from "@/inngest/client";
import { runProjectChecklistDocumentFunctionRegistration } from "@/inngest/registry";
import { runProjectChecklistDocument } from "@/lib/services/checklist-service";
import { enqueueProjectChecklistRun } from "@/lib/services/processing/checklist-queue-service";
import {
  ANTHROPIC_CHECKLIST_WORKER_CONCURRENCY_KEY,
  GLOBAL_ANTHROPIC_CHECKLIST_WORKERS,
  PER_USER_ACTIVE_CHECKLIST_DOCUMENTS,
  USER_CHECKLIST_RUN_DOCUMENT_CONCURRENCY_KEY
} from "@/lib/services/processing/checklist-concurrency-policy";

export const runProjectChecklistDocumentFunction = inngest.createFunction(
  {
    id: runProjectChecklistDocumentFunctionRegistration.id,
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
  },
  { event: runProjectChecklistDocumentFunctionRegistration.trigger.name },
  async ({ event }) => {
    return runProjectChecklistDocument({
      projectId: event.data.projectId,
      runId: event.data.runId,
      projectRunDocumentId: event.data.projectRunDocumentId,
      documentId: event.data.documentId,
      userId: event.data.userId,
      enqueueProjectRun: async (input) => {
        await enqueueProjectChecklistRun(input);
      }
    });
  }
);
