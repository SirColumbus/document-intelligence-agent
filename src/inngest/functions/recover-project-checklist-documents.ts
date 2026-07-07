import { inngest } from "@/inngest/client";
import { recoverProjectChecklistDocumentsFunctionRegistration } from "@/inngest/registry";
import { recoverProjectChecklistRunDocuments } from "@/lib/services/checklist-service";
import { enqueueProjectChecklistRunDocument } from "@/lib/services/processing/checklist-queue-service";

export const recoverProjectChecklistDocumentsFunction = inngest.createFunction(
  { id: recoverProjectChecklistDocumentsFunctionRegistration.id },
  { cron: recoverProjectChecklistDocumentsFunctionRegistration.trigger.schedule },
  async () => recoverProjectChecklistRunDocuments({
    enqueueDocumentRun: async (input) => {
      await enqueueProjectChecklistRunDocument(input);
    }
  })
);
