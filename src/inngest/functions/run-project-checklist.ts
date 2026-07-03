import { inngest } from "@/inngest/client";
import { runProjectChecklistFunctionRegistration } from "@/inngest/registry";
import { runProjectChecklist } from "@/lib/services/checklist-service";
import { enqueueProjectChecklistRunDocument } from "@/lib/services/processing/checklist-queue-service";

export const runProjectChecklistFunction = inngest.createFunction(
  {
    id: runProjectChecklistFunctionRegistration.id,
    concurrency: {
      limit: 1,
      key: "event.data.runId"
    }
  },
  { event: runProjectChecklistFunctionRegistration.trigger.name },
  async ({ event }) => {
    return runProjectChecklist({
      runId: event.data.runId,
      userId: event.data.userId,
      enqueueDocumentRun: async (input) => {
        await enqueueProjectChecklistRunDocument(input);
      }
    });
  }
);
