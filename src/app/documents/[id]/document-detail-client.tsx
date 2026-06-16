"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import type { DeleteDocumentResponse, DocumentDetails, QueueExtractionResponse } from "@/types/api";

type DocumentDetailClientProps = {
  initialDocument: DocumentDetails;
};

const PROCESSING_STATUSES = new Set<DocumentDetails["status"]>(["PENDING", "PROCESSING"]);
const VALID_STATUSES = new Set<DocumentDetails["status"]>(["PENDING", "PROCESSING", "EXTRACTED", "FAILED"]);

function isDocumentStatus(value: unknown): value is DocumentDetails["status"] {
  return typeof value === "string" && VALID_STATUSES.has(value as DocumentDetails["status"]);
}

function isDocumentDetails(value: unknown): value is DocumentDetails {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<DocumentDetails>;
  return typeof candidate.id === "string" && typeof candidate.fileName === "string" && isDocumentStatus(candidate.status);
}

function isQueueExtractionResponse(value: unknown): value is QueueExtractionResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<QueueExtractionResponse>;
  return typeof candidate.documentId === "string" && typeof candidate.queued === "boolean";
}

function isDeleteDocumentResponse(value: unknown): value is DeleteDocumentResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<DeleteDocumentResponse>;
  return typeof candidate.documentId === "string" && candidate.deleted === true;
}

function statusClassName(status: DocumentDetails["status"]): string {
  if (status === "EXTRACTED") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (status === "FAILED") {
    return "border-red-200 bg-red-50 text-red-700";
  }

  if (status === "PROCESSING") {
    return "border-sky-200 bg-sky-50 text-sky-700";
  }

  return "border-amber-200 bg-amber-50 text-amber-700";
}

function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }

  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function confidenceLabel(confidence: number): string {
  return `${Math.round(confidence * 100)}%`;
}

export function DocumentDetailClient({ initialDocument }: DocumentDetailClientProps): JSX.Element {
  const router = useRouter();
  const [document, setDocument] = useState<DocumentDetails>(initialDocument);
  const [isQueueing, setIsQueueing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);
  const hasQueuedExtraction = useRef(initialDocument.status !== "PENDING");

  const refreshDocument = useCallback(async (): Promise<void> => {
    const response = await fetch(`/api/documents/${document.id}`, {
      method: "GET",
      cache: "no-store"
    });
    const payload: unknown = await response.json();

    if (
      response.ok &&
      isApiSuccessResponse<DocumentDetails>(payload, isDocumentDetails)
    ) {
      startTransition(() => {
        setDocument(payload.data);
        setPollError(null);
      });
      return;
    }

    throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not refresh document status.");
  }, [document.id]);

  const queueExtraction = useCallback(async (): Promise<void> => {
    setIsQueueing(true);

    try {
      const response = await fetch(`/api/extract/${document.id}`, {
        method: "POST"
      });
      const payload: unknown = await response.json();

      if (
        response.ok &&
        isApiSuccessResponse<QueueExtractionResponse>(payload, isQueueExtractionResponse)
      ) {
        toast.success("Extraction queued.");
        await refreshDocument();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not queue extraction.");
    } catch (error) {
      hasQueuedExtraction.current = false;
      toast.error(error instanceof Error ? error.message : "Could not queue extraction.");
    } finally {
      setIsQueueing(false);
    }
  }, [document.id, refreshDocument]);

  async function deleteCurrentDocument(): Promise<void> {
    const confirmed = window.confirm("Delete this document and all generated records? This cannot be undone.");
    if (!confirmed) {
      return;
    }

    setIsDeleting(true);
    try {
      const response = await fetch(`/api/documents/${document.id}`, {
        method: "DELETE"
      });
      const payload: unknown = await response.json();

      if (
        response.ok &&
        isApiSuccessResponse<DeleteDocumentResponse>(payload, isDeleteDocumentResponse)
      ) {
        toast.success("Document deleted.");
        router.push("/library");
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not delete document.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete document.");
    } finally {
      setIsDeleting(false);
    }
  }

  useEffect(() => {
    if (document.status === "PENDING" && !hasQueuedExtraction.current) {
      hasQueuedExtraction.current = true;
      void queueExtraction();
    }
  }, [document.status, queueExtraction]);

  useEffect(() => {
    if (!PROCESSING_STATUSES.has(document.status)) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      void refreshDocument().catch((error: unknown) => {
        setPollError(error instanceof Error ? error.message : "Could not refresh document status.");
      });
    }, 2500);

    return () => window.clearInterval(intervalId);
  }, [document.status, refreshDocument]);

  return (
    <main className="grid min-h-[calc(100vh-3rem)] bg-[#f6f5f2] text-stone-950 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="min-w-0 border-r border-stone-200 px-4 py-6 md:px-8">
        <div className="mb-5 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Document</p>
              <h1 className="mt-2 text-xl font-semibold tracking-[-0.02em] text-stone-950">{document.fileName}</h1>
              <p className="mt-1 text-sm text-stone-500">
                {document.mimeType} · {formatBytes(document.sizeBytes)} · Uploaded {formatDate(document.uploadDate)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-medium ${statusClassName(document.status)}`}>
                {document.status}
              </span>
              <button
                type="button"
                onClick={() => void refreshDocument()}
                className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3 py-1 text-xs font-medium text-stone-600 transition hover:bg-stone-50 hover:text-stone-950 focus:outline-none focus:ring-2 focus:ring-stone-400 focus:ring-offset-2 focus:ring-offset-[#f6f5f2]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void deleteCurrentDocument()}
                className="inline-flex items-center gap-2 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-medium text-red-700 transition hover:border-red-300 focus:outline-none focus:ring-2 focus:ring-red-300 focus:ring-offset-2 focus:ring-offset-[#f6f5f2] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {isDeleting ? "Deleting" : "Delete"}
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-3 text-sm md:grid-cols-4">
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
              <span className="block text-xs font-medium text-stone-500">Type</span>
              <span className="mt-1 block text-stone-950">{document.documentType.replaceAll("_", " ")}</span>
            </div>
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
              <span className="block text-xs font-medium text-stone-500">Pages</span>
              <span className="mt-1 block text-stone-950">{document.pageCount ?? "Unknown"}</span>
            </div>
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
              <span className="block text-xs font-medium text-stone-500">Confidence</span>
              <span className="mt-1 block text-stone-950">{document.extraction ? confidenceLabel(document.extraction.confidence) : "Pending"}</span>
            </div>
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
              <span className="block text-xs font-medium text-stone-500">Artifacts</span>
              <span className="mt-1 block text-stone-950">{document.artifacts.length}</span>
            </div>
          </div>

          {isQueueing ? (
            <p className="mt-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-700">Extraction is being queued.</p>
          ) : null}
          {pollError ? (
            <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{pollError}</p>
          ) : null}
          {document.failureReason ? (
            <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{document.failureReason}</p>
          ) : null}
        </div>

        <div className="grid gap-4">
          <section className="min-h-64 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-medium text-stone-950">Raw text</h2>
            {document.rawText ? (
              <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-stone-200 bg-stone-50 p-4 text-xs leading-5 text-stone-700">
                {document.rawText}
              </pre>
            ) : (
              <p className="mt-3 text-sm text-stone-500">Raw OCR text appears here after processing starts.</p>
            )}
          </section>

          <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-medium text-stone-950">Extraction results</h2>
            {document.extraction ? (
              <pre className="mt-3 overflow-auto rounded-lg border border-stone-200 bg-stone-50 p-4 text-xs leading-5 text-stone-700">
                {JSON.stringify(document.extraction.fields, null, 2)}
              </pre>
            ) : (
              <p className="mt-3 text-sm text-stone-500">Structured fields and confidence score appear here.</p>
            )}
          </section>

          <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-medium text-stone-950">Agent chat</h2>
            <p className="mt-3 text-sm text-stone-500">Grounded document questions unlock after extraction.</p>
            <div className="mt-5 rounded-lg border border-stone-200 bg-stone-50 p-4 text-sm text-stone-500">
              Ask a question about this document after the extraction and retrieval layers are ready.
            </div>
          </section>
        </div>
      </section>

      <aside className="px-4 py-6 md:px-6">
        <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 text-stone-600" aria-hidden="true" />
            <h2 className="text-sm font-medium text-stone-950">Artifact panel</h2>
          </div>
          {document.artifacts.length > 0 ? (
            <ul className="mt-4 space-y-3">
              {document.artifacts.map((artifact) => (
                <li key={artifact.id} className="rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm text-stone-950">
                  <span className="font-medium">{artifact.type.replaceAll("_", " ")}</span>
                  <span className="mt-1 block text-xs text-stone-500">Current version: {artifact.currentVersionId ?? "None"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm leading-6 text-stone-500">Generate versioned summaries, clauses, tables, reports, and risk flags after extraction.</p>
          )}
        </section>

        <section className="mt-4 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-medium text-stone-950">Lifecycle</h2>
          <ol className="mt-4 space-y-3 text-sm text-stone-600">
            {["PENDING", "PROCESSING", "EXTRACTED", "FAILED"].map((status) => (
              <li key={status} className="flex items-center gap-3">
                <span className={`h-2 w-2 rounded-full ${document.status === status ? "bg-stone-950" : "bg-stone-300"}`} />
                {status}
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </main>
  );
}
