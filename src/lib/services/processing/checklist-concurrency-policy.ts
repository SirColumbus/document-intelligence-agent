import type { ProjectChecklistRunDocumentStatus } from "@prisma/client";

export const PROJECT_DOCUMENT_CONCURRENCY = 5;
export const PER_USER_ACTIVE_CHECKLIST_DOCUMENTS = PROJECT_DOCUMENT_CONCURRENCY;
export const GLOBAL_ANTHROPIC_CHECKLIST_WORKERS = 8;
export const ANTHROPIC_MODEL_CONCURRENCY_LIMIT = PROJECT_DOCUMENT_CONCURRENCY;

export const ANTHROPIC_CHECKLIST_WORKER_CONCURRENCY_KEY = "'anthropic:checklist-workers'";
export const USER_CHECKLIST_RUN_DOCUMENT_CONCURRENCY_KEY = "event.data.userId";
export const PROJECT_CHECKLIST_RUN_DOCUMENT_CONCURRENCY_KEY = "event.data.projectRunDocumentId";

export const PROJECT_CHECKLIST_RUN_DOCUMENT_ACTIVE_STATUSES = [
  "STARTING_CHECKLIST",
  "RUNNING_CHECKLIST",
  "CHECKLIST_COMPLETED",
  "MATRIX_PERSISTING"
] as const satisfies readonly ProjectChecklistRunDocumentStatus[];

export const PROJECT_CHECKLIST_RUN_DOCUMENT_EXECUTABLE_STATUSES = [
  "QUEUED",
  ...PROJECT_CHECKLIST_RUN_DOCUMENT_ACTIVE_STATUSES
] as const satisfies readonly ProjectChecklistRunDocumentStatus[];

export function getProjectChecklistDocumentConcurrency(totalDocumentCount: number): number {
  const normalizedDocumentCount = Math.trunc(totalDocumentCount);
  if (!Number.isFinite(normalizedDocumentCount) || normalizedDocumentCount < 1) {
    return 1;
  }

  return Math.min(normalizedDocumentCount, PROJECT_DOCUMENT_CONCURRENCY);
}
