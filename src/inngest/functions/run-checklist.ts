import { inngest } from "@/inngest/client";
import { runChecklistFunctionRegistration } from "@/inngest/registry";
import { runDocumentChecklist } from "@/lib/services/checklist-service";

export const runChecklistFunction = inngest.createFunction(
  {
    id: runChecklistFunctionRegistration.id,
    concurrency: {
      limit: 1,
      key: "event.data.runId"
    }
  },
  { event: runChecklistFunctionRegistration.trigger.name },
  async ({ event }) => {
    return runDocumentChecklist({
      runId: event.data.runId,
      userId: event.data.userId
    });
  }
);
