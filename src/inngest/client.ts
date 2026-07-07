import { Inngest } from "inngest";

export const inngest = new Inngest({ id: "document-intelligence-agent" });

export type ProcessDocumentEvent = {
  name: "document/process.requested";
  data: {
    documentId: string;
    userId: string;
    processingRunId: string;
  };
};

export type DocumentProcessingOutboxDispatchRequestedEvent = {
  name: "document-processing-outbox/dispatch.requested";
  data: {
    outboxId: string;
    documentId: string;
    processingRunId: string;
    userId: string;
  };
};

export type ContinueDocumentEmbeddingIndexingEvent = {
  name: "document/embedding-indexing.continue";
  data: {
    documentId: string;
    userId: string;
    processingRunId: string;
    indexingSliceSize?: number;
  };
};

export type ContinueDocumentMetadataExtractionEvent = {
  name: "document/metadata-extraction.continue";
  data: {
    documentId: string;
    userId: string;
    processingRunId: string;
  };
};

export type RunChecklistEvent = {
  name: "checklist/run.requested";
  data: {
    documentId: string;
    runId: string;
    userId: string;
  };
};

export type RunProjectChecklistEvent = {
  name: "checklist/project-run.requested";
  data: {
    projectId: string;
    runId: string;
    userId: string;
  };
};


export type RunProjectChecklistDocumentEvent = {
  name: "checklist/project-document-run.requested";
  data: {
    projectId: string;
    runId: string;
    projectRunDocumentId: string;
    documentId: string;
    userId: string;
  };
};
