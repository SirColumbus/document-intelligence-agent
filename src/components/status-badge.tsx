import type { DocumentStatus } from "@prisma/client";
import type { DocumentProcessingState } from "@/types/api";

type StatusBadgeProps = {
  status: DocumentStatus;
  processingState?: DocumentProcessingState;
};

const statusStyles: Record<DocumentStatus, string> = {
  PENDING: "border-amber-200 bg-amber-50 text-amber-700",
  PROCESSING: "border-sky-200 bg-sky-50 text-sky-700",
  EXTRACTED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  FAILED: "border-red-200 bg-red-50 text-red-700"
};

export function formatProcessingStatusLabel(processingState: DocumentProcessingState, fallbackStatus?: DocumentStatus): string {
  if (processingState.stalled) {
    return "Stalled";
  }

  if (processingState.stageStatus === "FAILED") {
    return "Failed";
  }

  if (processingState.currentStage === "QUEUED") {
    return "Queued";
  }

  if (processingState.currentStage === "TEXT_EXTRACTION") {
    return "Extracting";
  }

  if (processingState.currentStage === "CHUNKING") {
    return "Chunking";
  }

  if (processingState.currentStage === "EMBEDDING_INDEXING") {
    return "Indexing";
  }

  if (processingState.currentStage === "METADATA_EXTRACTION") {
    return "Metadata";
  }

  return fallbackStatus ? formatStatus(fallbackStatus) : "Ready";
}

function formatStatus(status: DocumentStatus): string {
  return status.charAt(0) + status.slice(1).toLowerCase();
}

export function StatusBadge({ processingState, status }: StatusBadgeProps): JSX.Element {
  const label = processingState ? formatProcessingStatusLabel(processingState, status) : formatStatus(status);
  const fullLabel = processingState?.message ?? label;

  return (
    <span
      aria-label={`Status: ${fullLabel}`}
      title={fullLabel}
      className={`inline-flex min-w-[68px] max-w-full items-center justify-center overflow-hidden whitespace-nowrap rounded-full border px-2 py-1 text-[11px] font-normal leading-none ${statusStyles[status]}`}
    >
      {label}
    </span>
  );
}
