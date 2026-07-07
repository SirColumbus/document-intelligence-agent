import { inngest } from "@/inngest/client";
import { continueDocumentEmbeddingIndexingFunctionRegistration } from "@/inngest/registry";
import { continueDocumentEmbeddingIndexing } from "@/lib/services/processing/document-processing-service";

export const continueDocumentEmbeddingIndexingFunction = inngest.createFunction(
  {
    id: continueDocumentEmbeddingIndexingFunctionRegistration.id,
    concurrency: {
      limit: 1,
      key: "event.data.documentId"
    }
  },
  { event: continueDocumentEmbeddingIndexingFunctionRegistration.trigger.name },
  async ({ event }) => continueDocumentEmbeddingIndexing({
    documentId: event.data.documentId,
    userId: event.data.userId,
    processingRunId: event.data.processingRunId,
    indexingSliceSize: event.data.indexingSliceSize
  })
);
