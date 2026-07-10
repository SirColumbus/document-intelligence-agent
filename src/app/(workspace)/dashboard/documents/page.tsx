import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listDocumentTableSummariesForUser } from "@/lib/services/document-service";
import { UploadDocumentsDialog } from "@/components/upload-documents-dialog";
import { DocumentIntentLink } from "@/components/document-intent-link";
import { DocumentRoutePrefetcher } from "@/components/document-route-prefetcher";
import { LibraryFilterBar, type LibraryCreatedFilter, type LibraryStatusFilter } from "@/components/library-filter-bar";
import { DocumentRowActions } from "@/components/document-row-actions";
import { StatusBadge } from "@/components/status-badge";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import type { DocumentSummary } from "@/types/api";

const DOCUMENTS_PAGE_SIZE = 12;
const DOCUMENTS_PATH = "/dashboard/documents";
export const unstable_dynamicStaleTime = 300;

type DocumentsPageProps = {
  searchParams: Promise<{
    q?: string | string[];
    created?: string | string[];
    status?: string | string[];
    after?: string | string[];
    before?: string | string[];
  }>;
};

type DocumentQueryState = {
  query: string;
  created: LibraryCreatedFilter;
  status: LibraryStatusFilter;
  after: string | null;
  before: string | null;
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(new Date(value));
}

function formatDocumentType(value: DocumentSummary["documentType"]): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}...` : value;
}

function EmptyDocumentsIcon(): JSX.Element {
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

function normalizeCursorParam(value: string): string | null {
  const cursor = value.trim();
  return cursor.length > 0 ? cursor : null;
}

function buildDocumentsHref(
  query: string,
  created: LibraryCreatedFilter,
  status: LibraryStatusFilter,
  cursor: { direction: "after" | "before"; value: string } | null = null
): string {
  const params = new URLSearchParams();

  if (query.trim().length > 0) {
    params.set("q", query.trim());
  }

  if (created !== "all") {
    params.set("created", created);
  }

  if (status !== "all") {
    params.set("status", status);
  }

  if (cursor) {
    params.set(cursor.direction, cursor.value);
  }

  const search = params.toString();
  return search.length > 0 ? `${DOCUMENTS_PATH}?${search}` : DOCUMENTS_PATH;
}

function hasActiveFilters(query: string, created: LibraryCreatedFilter, status: LibraryStatusFilter): boolean {
  return query.trim().length > 0 || created !== "all" || status !== "all";
}

function UploadDocumentAction(): JSX.Element {
  return (
    <UploadDocumentsDialog
      allowMultiple
      buttonClassName="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#111] px-3 text-sm font-normal text-white transition hover:bg-[#2a2a2a] focus:outline-none focus:ring-2 focus:ring-[#777]"
      buttonLabel="Upload documents"
      mode="standalone"
    />
  );
}

export async function DocumentsTable({
  state,
  userId
}: {
  state: DocumentQueryState;
  userId: string;
}): Promise<JSX.Element> {
  const { query, created, status, after, before } = state;
  const { documents, hasPreviousPage = false, hasNextPage, previousCursor = null, nextCursor = null } =
    await listDocumentTableSummariesForUser(userId, {
      query,
      createdFrom: createdFilterStart(created),
      status: status === "all" ? null : status,
      after,
      before,
      take: DOCUMENTS_PAGE_SIZE,
      includeTotalCount: false
    });
  const isFiltered = hasActiveFilters(query, created, status);
  const previousPageHref = previousCursor
    ? buildDocumentsHref(query, created, status, {
        direction: "before",
        value: previousCursor
      })
    : null;
  const nextPageHref = nextCursor
    ? buildDocumentsHref(query, created, status, {
        direction: "after",
        value: nextCursor
      })
    : null;
  const documentDetailHrefs = documents.map((document) => `${DOCUMENTS_PATH}/${document.id}`);

  return (
    <>
      <DocumentRoutePrefetcher hrefs={documentDetailHrefs} />
      <section className="mt-[31px] overflow-x-auto">
        <table className="w-full min-w-[1054px] table-fixed border-collapse">
          <colgroup>
            <col className="w-[40px]" />
            <col className="w-[180px]" />
            <col />
            <col className="w-[160px]" />
            <col className="w-[170px]" />
            <col className="w-[120px]" />
            <col className="w-[160px]" />
            <col className="w-[64px]" />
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
              <th className="h-10 px-3 align-middle font-medium">Project</th>
              <th className="h-10 px-3 align-middle font-medium">Type</th>
              <th className="h-10 px-3 align-middle font-medium">Status</th>
              <th className="h-10 px-3 align-middle font-medium">Last updated</th>
              <th className="h-10 px-3 align-middle font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {documents.map((document) => {
              const documentHref = `${DOCUMENTS_PATH}/${document.id}`;

              return (
                <tr key={document.id} className="border-b border-[#f2f2f2] text-sm text-[#555] hover:bg-[#fafafa]">
                  <td className="h-12 px-3 align-middle">
                    <input
                      type="checkbox"
                      aria-label={`Select ${document.displayName}`}
                      className="h-4 w-4 rounded border-[#d8d8d8] text-[#111] focus:ring-[#d7d7d7]"
                    />
                  </td>
                  <td className="h-12 p-0 align-middle">
                    <DocumentIntentLink
                      href={documentHref}
                      aria-label={`Open ${document.displayName}`}
                      className="flex h-12 items-center px-3 text-[#555] hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#777]"
                    >
                      {shortId(document.id)}
                    </DocumentIntentLink>
                  </td>
                  <td className="h-12 p-0 align-middle font-medium text-[#333]">
                    <DocumentIntentLink
                      href={documentHref}
                      aria-label={`Open ${document.displayName}`}
                      className="flex min-h-12 flex-col justify-center px-3 hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#777]"
                    >
                      <span className="truncate">{document.displayName}</span>
                      {document.failureReason ? (
                        <span className="block truncate text-xs font-normal text-[#b42318]">{document.failureReason}</span>
                      ) : null}
                    </DocumentIntentLink>
                  </td>
                  <td className="h-12 p-0 align-middle">
                    <DocumentIntentLink
                      href={documentHref}
                      aria-label={`Open ${document.displayName}`}
                      className="flex h-12 items-center px-3 hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#777]"
                    >
                      <span className={document.project ? "truncate text-[#555]" : "truncate text-[#aaa]"}>
                        {document.project?.name ?? "No project"}
                      </span>
                    </DocumentIntentLink>
                  </td>
                  <td className="h-12 p-0 align-middle">
                    <DocumentIntentLink
                      href={documentHref}
                      aria-label={`Open ${document.displayName}`}
                      className="flex h-12 items-center px-3 hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#777]"
                    >
                      {formatDocumentType(document.documentType)}
                    </DocumentIntentLink>
                  </td>
                  <td className="h-12 p-0 align-middle">
                    <DocumentIntentLink
                      href={documentHref}
                      aria-label={`Open ${document.displayName}`}
                      className="flex h-12 items-center px-3 hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#777]"
                    >
                      <StatusBadge status={document.status} processingState={document.processingState} />
                    </DocumentIntentLink>
                  </td>
                  <td className="h-12 p-0 align-middle">
                    <DocumentIntentLink
                      href={documentHref}
                      aria-label={`Open ${document.displayName}`}
                      className="flex h-12 items-center px-3 hover:text-[#111] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#777]"
                    >
                      {formatDate(document.updatedAt)}
                    </DocumentIntentLink>
                  </td>
                  <td className="h-12 px-3 align-middle">
                    <DocumentRowActions
                      document={{
                        id: document.id,
                        displayName: document.displayName,
                        description: document.description
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {documents.length === 0 ? (
          <div className="flex min-h-[328px] flex-col items-center justify-center pt-7 text-center text-[#171717]">
            <EmptyDocumentsIcon />
            <p className="mt-3 text-sm font-semibold text-[#555]">{isFiltered ? "No matching documents" : "No documents yet"}</p>
            <div className="mt-4">
              <UploadDocumentsDialog
                allowMultiple
                buttonClassName="inline-flex h-8 items-center justify-center rounded-lg border border-[#e5e5e5] bg-white px-3 text-sm font-semibold text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#f7f7f7] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
                buttonLabel="Upload documents"
                mode="standalone"
                showButtonIcon={false}
              />
            </div>
          </div>
        ) : null}
      </section>

      <div className="mt-[76px] flex gap-2">
        {hasPreviousPage && previousPageHref ? (
          <Link
            href={previousPageHref}
            prefetch={false}
            aria-label="Previous page"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#555] transition hover:bg-[#f7f7f7] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : (
          <button
            type="button"
            aria-label="Previous page"
            disabled
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#aaa] disabled:cursor-not-allowed"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {hasNextPage && nextPageHref ? (
          <Link
            href={nextPageHref}
            prefetch={false}
            aria-label="Next page"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#555] transition hover:bg-[#f7f7f7] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : (
          <button
            type="button"
            aria-label="Next page"
            disabled
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#aaa] disabled:cursor-not-allowed"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </>
  );
}

export default async function DocumentsPage({ searchParams }: DocumentsPageProps): Promise<JSX.Element> {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  if (!user) {
    redirect("/auth?mode=login");
  }

  const { q, created: createdParam, status: statusParam, after: afterParam, before: beforeParam } = params;
  const query = getSingleParam(q);
  const createdCandidate = getSingleParam(createdParam);
  const statusCandidate = getSingleParam(statusParam);
  const created = isCreatedFilter(createdCandidate) ? createdCandidate : "all";
  const status = isStatusFilter(statusCandidate) ? statusCandidate : "all";
  const before = normalizeCursorParam(getSingleParam(beforeParam));
  const after = before ? null : normalizeCursorParam(getSingleParam(afterParam));
  const state = { query, created, status, after, before } satisfies DocumentQueryState;

  return (
    <main className="min-h-screen bg-white text-[#171717]">
      <section className="px-[55px] pb-10 pt-7 max-md:px-5">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h1 className="text-[25px] font-semibold leading-[1.15] tracking-[-0.015em] text-[#171717]">Documents</h1>
            <p className="mt-3 text-sm leading-none text-[#8a8a8a]">Upload and manage source documents.</p>
          </div>
          <UploadDocumentAction />
        </div>

        <LibraryFilterBar query={query} created={created} status={status} />

        {await DocumentsTable({ state, userId: user.id })}
      </section>
    </main>
  );
}
