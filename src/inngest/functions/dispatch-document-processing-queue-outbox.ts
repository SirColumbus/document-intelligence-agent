import { inngest } from "@/inngest/client";
import {
  dispatchDocumentProcessingQueueOutboxFunctionRegistration,
  dispatchRequestedDocumentProcessingQueueOutboxFunctionRegistration
} from "@/inngest/registry";
import {
  processDocumentProcessingQueueOutboxEntry,
  processPendingDocumentProcessingQueueOutbox
} from "@/lib/services/processing/document-queue-service";

export const dispatchDocumentProcessingQueueOutboxFunction = inngest.createFunction(
  { id: dispatchDocumentProcessingQueueOutboxFunctionRegistration.id },
  { cron: dispatchDocumentProcessingQueueOutboxFunctionRegistration.trigger.schedule },
  async () => processPendingDocumentProcessingQueueOutbox()
);

export const dispatchRequestedDocumentProcessingQueueOutboxFunction = inngest.createFunction(
  { id: dispatchRequestedDocumentProcessingQueueOutboxFunctionRegistration.id },
  { event: dispatchRequestedDocumentProcessingQueueOutboxFunctionRegistration.trigger.name },
  async ({ event }) => processDocumentProcessingQueueOutboxEntry(event.data.outboxId)
);
