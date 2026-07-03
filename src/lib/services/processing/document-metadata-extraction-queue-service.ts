import { inngest, type ContinueDocumentMetadataExtractionEvent } from "@/inngest/client";

export const DOCUMENT_METADATA_EXTRACTION_QUEUE_FAILURE_REASON = "Optional metadata extraction could not be queued.";

export type EnqueueDocumentMetadataExtractionInput = ContinueDocumentMetadataExtractionEvent["data"];

export type EnqueueDocumentMetadataExtractionResult = {
  documentId: string;
  queued: true;
};

export async function enqueueDocumentMetadataExtraction(
  input: EnqueueDocumentMetadataExtractionInput
): Promise<EnqueueDocumentMetadataExtractionResult> {
  await inngest.send({
    name: "document/metadata-extraction.continue",
    data: {
      documentId: input.documentId,
      userId: input.userId,
      processingRunId: input.processingRunId
    }
  } satisfies ContinueDocumentMetadataExtractionEvent);

  return {
    documentId: input.documentId,
    queued: true
  };
}
