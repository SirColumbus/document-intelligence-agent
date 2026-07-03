import { continueDocumentEmbeddingIndexingFunction } from "@/inngest/functions/continue-document-embedding-indexing";
import { continueDocumentMetadataExtractionFunction } from "@/inngest/functions/continue-document-metadata-extraction";
import {
  dispatchDocumentProcessingQueueOutboxFunction,
  dispatchRequestedDocumentProcessingQueueOutboxFunction
} from "@/inngest/functions/dispatch-document-processing-queue-outbox";
import { processDocumentFunction } from "@/inngest/functions/process-document";
import { recoverDocumentProcessingFunction } from "@/inngest/functions/recover-document-processing";
import { runChecklistFunction } from "@/inngest/functions/run-checklist";
import { runProjectChecklistFunction } from "@/inngest/functions/run-project-checklist";
import { runProjectChecklistDocumentFunction } from "@/inngest/functions/run-project-checklist-document";
import { storageCleanupFunction } from "@/inngest/functions/storage-cleanup";

export const inngestFunctions = [
  processDocumentFunction,
  continueDocumentEmbeddingIndexingFunction,
  continueDocumentMetadataExtractionFunction,
  recoverDocumentProcessingFunction,
  dispatchDocumentProcessingQueueOutboxFunction,
  dispatchRequestedDocumentProcessingQueueOutboxFunction,
  runChecklistFunction,
  runProjectChecklistFunction,
  runProjectChecklistDocumentFunction,
  storageCleanupFunction
];
