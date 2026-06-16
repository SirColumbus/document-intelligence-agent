import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listDocumentsForUser, toDocumentSummary } from "@/lib/services/document-service";
import { CreatePipelineDialog } from "@/components/create-pipeline-dialog";
import { AppShell } from "@/components/app-shell";
import { LibraryFilterBar, type LibraryCreatedFilter, type LibraryStatusFilter } from "@/components/library-filter-bar";
import { LibraryUpdateNotice } from "@/components/library-update-notice";
import { SupabaseSetupPanel } from "@/components/supabase-setup-panel";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isDatabaseConfigured, isSupabaseAuthConfigured } from "@/lib/env";
import type { DocumentSummary } from "@/types/api";

export const dynamic = "force-dynamic";

type LibraryPageProps = {
  searchParams: Promise<{
    q?: string | string[];
    created?: string | string[];
    status?: string | string[];
  }>;
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(new Date(value));
}

function statusClassName(status: DocumentSummary["status"]): string {
  if (status === "EXTRACTED") {
    return "text-[#1f1f1f]";
  }

  if (status === "FAILED") {
    return "text-[#b42318]";
  }

  if (status === "PROCESSING") {
    return "text-[#175cd3]";
  }

  return "text-[#777]";
}

function formatDocumentType(value: DocumentSummary["documentType"]): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatStatus(value: DocumentSummary["status"]): string {
  return value.charAt(0) + value.slice(1).toLowerCase();
}

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}...` : value;
}

function EmptyLibraryIcon(): JSX.Element {
  return (
    <svg className="h-[58px] w-[58px]" viewBox="0 0 58 58" fill="none" aria-hidden="true">
      <path
        d="M18.5 28.5H28.2L36.2 20.5H45.5C50.2 20.5 53 23 53 27.1C53 31.2 50.2 33.7 45.5 33.7H35.8L27.8 41.7H18.5C13.8 41.7 11 39.2 11 35.1C11 31 13.8 28.5 18.5 28.5Z"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      <path d="M27.6 20.5L45.1 38" stroke="currentColor" strokeWidth="1.25" />
      <path d="M19.3 29.2L35 44.8" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="20" cy="20.5" r="5.6" fill="white" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="48.4" cy="41.7" r="5.6" fill="white" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

function getSingleParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }

  return value ?? "";
}

function isCreatedFilter(value: string): value is LibraryCreatedFilter {
  return value === "all" || value === "today" || value === "7d" || value === "30d";
}

function isStatusFilter(value: string): value is LibraryStatusFilter {
  return value === "all" || value === "PENDING" || value === "PROCESSING" || value === "EXTRACTED" || value === "FAILED";
}

function createdFilterStart(created: LibraryCreatedFilter): Date | null {
  if (created === "all") {
    return null;
  }

  const start = new Date();
  start.setHours(0, 0, 0, 0);

  if (created === "7d") {
    start.setDate(start.getDate() - 6);
  }

  if (created === "30d") {
    start.setDate(start.getDate() - 29);
  }

  return start;
}

function filterDocuments(
  documents: DocumentSummary[],
  query: string,
  created: LibraryCreatedFilter,
  status: LibraryStatusFilter
): DocumentSummary[] {
  const normalizedQuery = query.trim().toLowerCase();
  const start = createdFilterStart(created);

  return documents.filter((document) => {
    const matchesQuery =
      normalizedQuery.length === 0 ||
      document.id === query.trim() ||
      document.fileName.toLowerCase().includes(normalizedQuery);
    const matchesStatus = status === "all" || document.status === status;
    const matchesCreated = start === null || new Date(document.uploadDate) >= start;

    return matchesQuery && matchesStatus && matchesCreated;
  });
}

export default async function LibraryPage({ searchParams }: LibraryPageProps): Promise<JSX.Element> {
  if (!isSupabaseAuthConfigured()) {
    return (
      <AppShell active="library" title="Library" subtitle="Authentication setup required">
        <SupabaseSetupPanel />
      </AppShell>
    );
  }

  if (!isDatabaseConfigured()) {
    return (
      <AppShell active="library" title="Library" subtitle="Database setup required">
        <SupabaseSetupPanel variant="database" />
      </AppShell>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  const { q, created: createdParam, status: statusParam } = await searchParams;
  const query = getSingleParam(q);
  const createdCandidate = getSingleParam(createdParam);
  const statusCandidate = getSingleParam(statusParam);
  const created = isCreatedFilter(createdCandidate) ? createdCandidate : "all";
  const status = isStatusFilter(statusCandidate) ? statusCandidate : "all";
  const documents = (await listDocumentsForUser(user.id)).map(toDocumentSummary);
  const visibleDocuments = filterDocuments(documents, query, created, status);

  return (
    <AppShell active="library" title="Library" subtitle="Documents, statuses, extractions, and artifacts">
      <main className="min-h-screen bg-white text-[#171717]">
      <LibraryUpdateNotice />

      <section className="px-[55px] pb-10 pt-7 max-md:px-5">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h1 className="text-[25px] font-semibold leading-[1.15] tracking-[-0.015em] text-[#171717]">Pipelines</h1>
            <p className="mt-3 text-sm leading-none text-[#8a8a8a]">Create and manage document pipelines.</p>
          </div>
          <CreatePipelineDialog
            buttonClassName="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#111] px-3 text-sm font-normal text-white transition hover:bg-[#2a2a2a] focus:outline-none focus:ring-2 focus:ring-[#777]"
            buttonLabel="Create pipeline"
          />
        </div>

        <LibraryFilterBar query={query} created={created} status={status} />

        <section className="mt-[31px] overflow-x-auto">
          <table className="w-full min-w-[980px] table-fixed border-collapse">
            <colgroup>
              <col className="w-[40px]" />
              <col className="w-[180px]" />
              <col />
              <col className="w-[170px]" />
              <col className="w-[120px]" />
              <col className="w-[150px]" />
              <col className="w-[160px]" />
            </colgroup>
            <thead>
              <tr className="border-b border-[#efefef] text-left text-sm font-medium text-[#555]">
                <th className="h-10 px-3 align-middle font-medium">
                  <input
                    type="checkbox"
                    aria-label="Select all documents"
                    className="h-4 w-4 rounded border-[#d8d8d8] text-[#111] focus:ring-[#d7d7d7]"
                  />
                </th>
                <th className="h-10 px-3 align-middle font-medium">ID</th>
                <th className="h-10 px-3 align-middle font-medium">Name</th>
                <th className="h-10 px-3 align-middle font-medium">Type</th>
                <th className="h-10 px-3 align-middle font-medium">Status</th>
                <th className="h-10 px-3 align-middle font-medium">Created</th>
                <th className="h-10 px-3 align-middle font-medium">Last updated</th>
              </tr>
            </thead>
            <tbody>
              {visibleDocuments.map((document) => (
                <tr key={document.id} className="border-b border-[#f2f2f2] text-sm text-[#555] hover:bg-[#fafafa]">
                  <td className="h-12 px-3 align-middle">
                    <input
                      type="checkbox"
                      aria-label={`Select ${document.fileName}`}
                      className="h-4 w-4 rounded border-[#d8d8d8] text-[#111] focus:ring-[#d7d7d7]"
                    />
                  </td>
                  <td className="h-12 px-3 align-middle">
                    <Link href={`/documents/${document.id}`} className="text-[#555] hover:text-[#111]">
                      {shortId(document.id)}
                    </Link>
                  </td>
                  <td className="h-12 truncate px-3 align-middle font-medium text-[#333]">
                    <Link href={`/documents/${document.id}`} className="hover:text-[#111]">
                      {document.fileName}
                    </Link>
                    {document.failureReason ? <span className="block truncate text-xs font-normal text-[#b42318]">{document.failureReason}</span> : null}
                  </td>
                  <td className="h-12 px-3 align-middle">{formatDocumentType(document.documentType)}</td>
                  <td className={`h-12 px-3 align-middle font-medium ${statusClassName(document.status)}`}>{formatStatus(document.status)}</td>
                  <td className="h-12 px-3 align-middle">{formatDate(document.uploadDate)}</td>
                  <td className="h-12 px-3 align-middle">{formatDate(document.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {visibleDocuments.length === 0 ? (
            <div className="flex min-h-[328px] flex-col items-center justify-center pt-7 text-center text-[#171717]">
              <EmptyLibraryIcon />
              <p className="mt-3 text-sm font-semibold text-[#555]">{documents.length === 0 ? "No documents yet" : "No matching documents"}</p>
              <div className="mt-4">
                <CreatePipelineDialog
                  buttonClassName="inline-flex h-8 items-center justify-center rounded-lg border border-[#e5e5e5] bg-white px-3 text-sm font-semibold text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#f7f7f7] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
                  buttonLabel="Get started with documents"
                  showButtonIcon={false}
                />
              </div>
            </div>
          ) : null}
        </section>

        <div className="mt-[76px] flex gap-2">
          <button
            type="button"
            aria-label="Previous page"
            disabled
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#aaa] disabled:cursor-not-allowed"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next page"
            disabled
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#aaa] disabled:cursor-not-allowed"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </section>
      </main>
    </AppShell>
  );
}
