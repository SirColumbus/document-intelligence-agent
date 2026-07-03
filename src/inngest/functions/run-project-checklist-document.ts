import { inngest } from "@/inngest/client";
import { runProjectChecklistDocumentFunctionRegistration } from "@/inngest/registry";
import { runProjectChecklistDocument } from "@/lib/services/checklist-service";

export const runProjectChecklistDocumentFunction = inngest.createFunction(
  {
    id: runProjectChecklistDocumentFunctionRegistration.id,
    concurrency: {
      limit: 1,
      key: "event.data.projectRunDocumentId"
    }
  },
  { event: runProjectChecklistDocumentFunctionRegistration.trigger.name },
  async ({ event }) => {
    return runProjectChecklistDocument({
      projectId: event.data.projectId,
      runId: event.data.runId,
      projectRunDocumentId: event.data.projectRunDocumentId,
      documentId: event.data.documentId,
      userId: event.data.userId
    });
  }
);
