import { inngest, type ContinueDocumentEmbeddingIndexingEvent } from "@/inngest/client";

export const DOCUMENT_EMBEDDING_QUEUE_FAILURE_REASON = "Document embedding indexing could not be queued. Please try again.";

export type EnqueueDocumentEmbeddingIndexingInput = ContinueDocumentEmbeddingIndexingEvent["data"];

export type EnqueueDocumentEmbeddingIndexingResult = {
  documentId: string;
  queued: true;
};

export async function enqueueDocumentEmbeddingIndexing(
  input: EnqueueDocumentEmbeddingIndexingInput
): Promise<EnqueueDocumentEmbeddingIndexingResult> {
  await inngest.send({
    name: "document/embedding-indexing.continue",
    data: {
      documentId: input.documentId,
      userId: input.userId,
      processingRunId: input.processingRunId,
      ...(input.indexingSliceSize !== undefined ? { indexingSliceSize: input.indexingSliceSize } : {})
    }
  } satisfies ContinueDocumentEmbeddingIndexingEvent);

  return {
    documentId: input.documentId,
    queued: true
  };
}
