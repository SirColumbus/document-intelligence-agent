import type {
  ContinueDocumentEmbeddingIndexingEvent,
  ContinueDocumentMetadataExtractionEvent,
  DocumentProcessingOutboxDispatchRequestedEvent,
  ProcessDocumentEvent,
  RunChecklistEvent,
  RunProjectChecklistDocumentEvent,
  RunProjectChecklistEvent
} from "@/inngest/client";
import type { QueueRegisteredFunction } from "@/types/api";

type InngestEventName =
  | ContinueDocumentEmbeddingIndexingEvent["name"]
  | ContinueDocumentMetadataExtractionEvent["name"]
  | DocumentProcessingOutboxDispatchRequestedEvent["name"]
  | ProcessDocumentEvent["name"]
  | RunChecklistEvent["name"]
  | RunProjectChecklistDocumentEvent["name"]
  | RunProjectChecklistEvent["name"];

type RegisteredInngestFunction = QueueRegisteredFunction & {
  trigger:
    | {
        type: "event";
        name: InngestEventName;
      }
    | {
        type: "cron";
        schedule: string;
      };
};

export const processDocumentFunctionRegistration = {
  id: "process-document",
  trigger: {
    type: "event",
    name: "document/process.requested"
  }
} as const satisfies RegisteredInngestFunction;

export const continueDocumentEmbeddingIndexingFunctionRegistration = {
  id: "continue-document-embedding-indexing",
  trigger: {
    type: "event",
    name: "document/embedding-indexing.continue"
  }
} as const satisfies RegisteredInngestFunction;

export const continueDocumentMetadataExtractionFunctionRegistration = {
  id: "continue-document-metadata-extraction",
  trigger: {
    type: "event",
    name: "document/metadata-extraction.continue"
  }
} as const satisfies RegisteredInngestFunction;

export const recoverDocumentProcessingFunctionRegistration = {
  id: "recover-document-processing",
  trigger: {
    type: "cron",
    schedule: "*/5 * * * *"
  }
} as const satisfies RegisteredInngestFunction;

export const dispatchDocumentProcessingQueueOutboxFunctionRegistration = {
  id: "dispatch-document-processing-queue-outbox",
  trigger: {
    type: "cron",
    schedule: "* * * * *"
  }
} as const satisfies RegisteredInngestFunction;

export const dispatchRequestedDocumentProcessingQueueOutboxFunctionRegistration = {
  id: "dispatch-requested-document-processing-queue-outbox",
  trigger: {
    type: "event",
    name: "document-processing-outbox/dispatch.requested"
  }
} as const satisfies RegisteredInngestFunction;

export const runChecklistFunctionRegistration = {
  id: "run-checklist",
  trigger: {
    type: "event",
    name: "checklist/run.requested"
  }
} as const satisfies RegisteredInngestFunction;

export const runProjectChecklistFunctionRegistration = {
  id: "run-project-checklist",
  trigger: {
    type: "event",
    name: "checklist/project-run.requested"
  }
} as const satisfies RegisteredInngestFunction;

export const runProjectChecklistDocumentFunctionRegistration = {
  id: "run-project-checklist-document",
  trigger: {
    type: "event",
    name: "checklist/project-document-run.requested"
  }
} as const satisfies RegisteredInngestFunction;

export const recoverProjectChecklistDocumentsFunctionRegistration = {
  id: "recover-project-checklist-documents",
  trigger: {
    type: "cron",
    schedule: "*/5 * * * *"
  }
} as const satisfies RegisteredInngestFunction;

export const storageCleanupFunctionRegistration = {
  id: "storage-cleanup",
  trigger: {
    type: "cron",
    schedule: "*/15 * * * *"
  }
} as const satisfies RegisteredInngestFunction;

export const inngestFunctionRegistrations = [
  processDocumentFunctionRegistration,
  continueDocumentEmbeddingIndexingFunctionRegistration,
  continueDocumentMetadataExtractionFunctionRegistration,
  recoverDocumentProcessingFunctionRegistration,
  dispatchDocumentProcessingQueueOutboxFunctionRegistration,
  dispatchRequestedDocumentProcessingQueueOutboxFunctionRegistration,
  runChecklistFunctionRegistration,
  runProjectChecklistFunctionRegistration,
  runProjectChecklistDocumentFunctionRegistration,
  recoverProjectChecklistDocumentsFunctionRegistration,
  storageCleanupFunctionRegistration
] as const satisfies readonly RegisteredInngestFunction[];

export function getActiveInngestFunctionRegistrations(input: {
  scheduledFunctionsEnabled: boolean;
}) {
  return input.scheduledFunctionsEnabled
    ? inngestFunctionRegistrations
    : inngestFunctionRegistrations.filter((registration) => registration.trigger.type !== "cron");
}
