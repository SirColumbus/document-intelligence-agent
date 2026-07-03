import { inngest } from "@/inngest/client";
import { processDocumentFunctionRegistration } from "@/inngest/registry";
import { processDocument } from "@/lib/services/processing/document-processing-service";

export const processDocumentFunction = inngest.createFunction(
  {
    id: processDocumentFunctionRegistration.id,
    concurrency: {
      limit: 1,
      key: "event.data.documentId"
    }
  },
  { event: processDocumentFunctionRegistration.trigger.name },
  async ({ event }) => {
    return processDocument({
      documentId: event.data.documentId,
      userId: event.data.userId,
      processingRunId: event.data.processingRunId
    });
  }
);
