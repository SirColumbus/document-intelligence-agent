import { inngest } from "@/inngest/client";
import { continueDocumentMetadataExtractionFunctionRegistration } from "@/inngest/registry";
import { continueDocumentMetadataExtraction } from "@/lib/services/processing/document-processing-service";

export const continueDocumentMetadataExtractionFunction = inngest.createFunction(
  {
    id: continueDocumentMetadataExtractionFunctionRegistration.id,
    concurrency: {
      limit: 1,
      key: "event.data.documentId"
    }
  },
  { event: continueDocumentMetadataExtractionFunctionRegistration.trigger.name },
  async ({ event }) => continueDocumentMetadataExtraction({
    documentId: event.data.documentId,
    userId: event.data.userId,
    processingRunId: event.data.processingRunId
  })
);
