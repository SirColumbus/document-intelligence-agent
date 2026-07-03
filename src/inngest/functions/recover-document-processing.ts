import { inngest } from "@/inngest/client";
import { recoverDocumentProcessingFunctionRegistration } from "@/inngest/registry";
import { recoverDocumentProcessingRuns } from "@/lib/services/processing/document-processing-service";

export const recoverDocumentProcessingFunction = inngest.createFunction(
  { id: recoverDocumentProcessingFunctionRegistration.id },
  { cron: recoverDocumentProcessingFunctionRegistration.trigger.schedule },
  async () => recoverDocumentProcessingRuns()
);
