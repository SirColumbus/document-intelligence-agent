import { redirect } from "next/navigation";
import { ArrowRight, Clock3 } from "lucide-react";
import { Suspense } from "react";
import { DocumentIntentLink } from "@/components/document-intent-link";
import { StatusBadge } from "@/components/status-badge";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { listDocumentTableSummariesForUser } from "@/lib/services/document-service";
import type { DocumentSummary } from "@/types/api";

export const dynamic = "force-dynamic";
export const unstable_dynamicStaleTime = 300;

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function RunRow({ document }: { document: DocumentSummary }): JSX.Element {
  return (
    <DocumentIntentLink
      href={`/dashboard/documents/${document.id}`}
      className="grid gap-3 border-b border-stone-200 px-4 py-4 transition last:border-b-0 hover:bg-stone-50 md:grid-cols-[minmax(0,1fr)_180px_150px_auto] md:items-center"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-stone-950">{document.displayName}</p>
        <p className="mt-1 truncate text-xs text-stone-500">{document.fileName}</p>
      </div>
      <StatusBadge status={document.status} processingState={document.processingState} />
      <span className="text-xs text-stone-500">{formatDateTime(document.updatedAt)}</span>
      <ArrowRight className="hidden h-4 w-4 text-stone-400 md:block" aria-hidden="true" />
    </DocumentIntentLink>
  );
}

function RunsFallback(): JSX.Element {
  return (
    <div role="status" aria-label="Loading recent runs">
      {["one", "two", "three", "four", "five"].map((row) => (
        <div
          key={row}
          className="grid gap-3 border-b border-stone-200 px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_180px_150px_auto] md:items-center"
        >
          <div className="min-w-0">
            <div className="h-4 w-56 animate-pulse rounded bg-stone-200" />
            <div className="mt-2 h-3 w-40 animate-pulse rounded bg-stone-200" />
          </div>
          <div className="h-5 w-24 animate-pulse rounded-full bg-stone-200" />
          <div className="h-3 w-20 animate-pulse rounded bg-stone-200" />
          <div className="hidden h-4 w-4 animate-pulse rounded bg-stone-200 md:block" />
        </div>
      ))}
    </div>
  );
}

async function RunsList({ userId }: { userId: string }): Promise<JSX.Element> {
  const runList = await listDocumentTableSummariesForUser(userId, {
    take: 25,
    includeTotalCount: false
  });

  if (runList.documents.length === 0) {
    return (
      <div className="px-4 py-12 text-center">
        <p className="text-sm font-medium text-stone-950">No runs yet.</p>
        <p className="mt-2 text-sm text-stone-500">Upload a document to start processing private files.</p>
      </div>
    );
  }

  return (
    <div>
      {runList.documents.map((document) => (
        <RunRow key={document.id} document={document} />
      ))}
    </div>
  );
}

export default async function RunsPage(): Promise<JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  return (
    <main className="min-h-screen bg-[#f6f5f2] text-[#1f1f1d]">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <section className="border-b border-stone-200 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">Workspace</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-[-0.02em] text-stone-950 md:text-4xl">Runs</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-600 md:text-base">
            Review recent document processing runs and jump back into the matching document.
          </p>
        </section>

        <section className="mt-6 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-4 py-4">
            <div>
              <h2 className="text-base font-semibold text-stone-950">Recent Runs</h2>
              <p className="mt-1 text-sm text-stone-500">Latest document activity ordered by intake time.</p>
            </div>
            <Clock3 className="h-5 w-5 text-stone-400" aria-hidden="true" />
          </div>

          <Suspense fallback={<RunsFallback />}>
            <RunsList userId={user.id} />
          </Suspense>
        </section>
      </div>
    </main>
  );
}
