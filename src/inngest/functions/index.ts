import { continueDocumentEmbeddingIndexingFunction } from "@/inngest/functions/continue-document-embedding-indexing";
import { continueDocumentMetadataExtractionFunction } from "@/inngest/functions/continue-document-metadata-extraction";
import {
  dispatchDocumentProcessingQueueOutboxFunction,
  dispatchRequestedDocumentProcessingQueueOutboxFunction
} from "@/inngest/functions/dispatch-document-processing-queue-outbox";
import { processDocumentFunction } from "@/inngest/functions/process-document";
import { recoverDocumentProcessingFunction } from "@/inngest/functions/recover-document-processing";
import { recoverProjectChecklistDocumentsFunction } from "@/inngest/functions/recover-project-checklist-documents";
import { runChecklistFunction } from "@/inngest/functions/run-checklist";
import { runProjectChecklistFunction } from "@/inngest/functions/run-project-checklist";
import { runProjectChecklistDocumentFunction } from "@/inngest/functions/run-project-checklist-document";
import { storageCleanupFunction } from "@/inngest/functions/storage-cleanup";
import { isProductionRuntime } from "@/lib/env";

const eventTriggeredInngestFunctions = [
  processDocumentFunction,
  continueDocumentEmbeddingIndexingFunction,
  continueDocumentMetadataExtractionFunction,
  dispatchRequestedDocumentProcessingQueueOutboxFunction,
  runChecklistFunction,
  runProjectChecklistFunction,
  runProjectChecklistDocumentFunction
];

const scheduledInngestFunctions = [
  recoverDocumentProcessingFunction,
  recoverProjectChecklistDocumentsFunction,
  dispatchDocumentProcessingQueueOutboxFunction,
  storageCleanupFunction
];

export const inngestFunctions = isProductionRuntime()
  ? [...eventTriggeredInngestFunctions, ...scheduledInngestFunctions]
  : eventTriggeredInngestFunctions;
