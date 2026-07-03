import { inngest, type RunChecklistEvent, type RunProjectChecklistDocumentEvent, type RunProjectChecklistEvent } from "@/inngest/client";

export const CHECKLIST_QUEUE_FAILURE_REASON = "Checklist run could not be queued. Please try again.";

export type EnqueueChecklistRunInput = RunChecklistEvent["data"];
export type EnqueueProjectChecklistRunDocumentInput = RunProjectChecklistDocumentEvent["data"];
export type EnqueueProjectChecklistRunInput = RunProjectChecklistEvent["data"];

export type EnqueueChecklistRunResult = {
  documentId: string;
  runId: string;
  queued: true;
};

export type EnqueueProjectChecklistRunResult = {
  projectId: string;
  runId: string;
  queued: true;
};

export type EnqueueProjectChecklistRunDocumentResult = {
  projectId: string;
  runId: string;
  projectRunDocumentId: string;
  documentId: string;
  queued: true;
};

export async function enqueueChecklistRun(input: EnqueueChecklistRunInput): Promise<EnqueueChecklistRunResult> {
  await inngest.send({
    name: "checklist/run.requested",
    data: {
      documentId: input.documentId,
      runId: input.runId,
      userId: input.userId
    }
  } satisfies RunChecklistEvent);

  return {
    documentId: input.documentId,
    runId: input.runId,
    queued: true
  };
}

export async function enqueueProjectChecklistRun(input: EnqueueProjectChecklistRunInput): Promise<EnqueueProjectChecklistRunResult> {
  await inngest.send({
    name: "checklist/project-run.requested",
    data: {
      projectId: input.projectId,
      runId: input.runId,
      userId: input.userId
    }
  } satisfies RunProjectChecklistEvent);

  return {
    projectId: input.projectId,
    runId: input.runId,
    queued: true
  };
}

export async function enqueueProjectChecklistRunDocument(
  input: EnqueueProjectChecklistRunDocumentInput
): Promise<EnqueueProjectChecklistRunDocumentResult> {
  await inngest.send({
    name: "checklist/project-document-run.requested",
    data: {
      projectId: input.projectId,
      runId: input.runId,
      projectRunDocumentId: input.projectRunDocumentId,
      documentId: input.documentId,
      userId: input.userId
    }
  } satisfies RunProjectChecklistDocumentEvent);

  return {
    projectId: input.projectId,
    runId: input.runId,
    projectRunDocumentId: input.projectRunDocumentId,
    documentId: input.documentId,
    queued: true
  };
}
