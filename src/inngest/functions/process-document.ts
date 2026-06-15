import { inngest } from "@/inngest/client";
import { processDocument } from "@/lib/services/processing/document-processing-service";

export const processDocumentFunction = inngest.createFunction(
  { id: "process-document" },
  { event: "document/process.requested" },
  async ({ event }) => {
    return processDocument({
      documentId: event.data.documentId,
      userId: event.data.userId
    });
  }
);
