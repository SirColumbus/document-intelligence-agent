import Link from "next/link";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import {
  ArrowLeft,
  FileText,
  UserPlus
} from "lucide-react";
import { AppError } from "@/lib/api-error";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isAppAdmin } from "@/lib/auth/user-role";
import type { TrustedAuthUser } from "@/lib/auth/trusted-auth-headers";
import { isTransientDatabaseError, withTransientDatabaseRetry } from "@/lib/server/database-errors";
import { logServerError } from "@/lib/server/logger";
import { Suspense } from "react";
import {
  listProjectDocumentSummariesForUser,
  type ProjectDocumentListItem,
  type ProjectDocumentSummaryList
} from "@/lib/services/document-service";
import { getProjectMatrixData, listProjectChecklistRunsForOwnedProject } from "@/lib/services/checklist-service";
import { getOwnedProject, listProjectOptionsForUser } from "@/lib/services/project-service";
import { UploadDocumentsDialog } from "@/components/upload-documents-dialog";
import { DocumentIntentLink } from "@/components/document-intent-link";
import { DocumentRoutePrefetcher } from "@/components/document-route-prefetcher";
import { ProjectChecklistRunPanel } from "@/components/project-checklist-run-panel";
import { ProjectCardActions } from "@/components/project-card-actions";
import { ProjectDocumentMembershipActions } from "@/components/project-document-membership-actions";
import { RouteIntentLink } from "@/components/route-intent-link";
import {
  ProjectHeaderNavigation,
  ProjectViewLayout,
  ProjectViewPanels,
  type ProjectDetailView
} from "@/components/project-detail-view-switcher";
import { ProjectMatrixDeferredView, ProjectMatrixView } from "@/components/project-matrix-view";
import type { ProjectChecklistRunDetails, ProjectMatrixData, ProjectOption } from "@/types/api";

export const dynamic = "force-dynamic";
export const unstable_dynamicStaleTime = 300;

const PROJECT_DOCUMENT_TAKE = 100;
const DEFAULT_PROJECT_DESCRIPTION =
  "Use this project to keep related source documents and matrix work organized for review.";
const PROJECT_DETAIL_DATABASE_RETRY_OPTIONS = {
  attempts: 3,
  delayMs: 250
} as const;

type ProjectDetailPageProps = {
  params: Promise<{
    projectId: string;
  }>;
  searchParams: Promise<{
    view?: string | string[];
  }>;
};

function formatRelativeTime(value: string | Date): string {
  const timestamp = new Date(value).getTime();

  if (!Number.isFinite(timestamp)) {
    return "recently";
  }

  const elapsedMs = Math.max(0, Date.now() - timestamp);

  if (elapsedMs < 60 * 1000) {
    return "just now";
  }

  const minutes = Math.floor(elapsedMs / (60 * 1000));
  if (minutes < 60) {
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days} ${days === 1 ? "day" : "days"} ago`;
  }

  const months = Math.floor(days / 30);
  if (months < 12) {
    return `${months} ${months === 1 ? "month" : "months"} ago`;
  }

  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? "year" : "years"} ago`;
}

function formatDocumentActivityTime(value: string | Date): string {
  const timestamp = new Date(value).getTime();

  if (!Number.isFinite(timestamp)) {
    return "recently";
  }

  const elapsedMs = Math.max(0, Date.now() - timestamp);
  const elapsedDays = Math.floor(elapsedMs / (24 * 60 * 60 * 1000));

  if (elapsedDays < 7) {
    return formatRelativeTime(value);
  }

  const date = new Date(timestamp);
  const now = new Date();
  const options: Intl.DateTimeFormatOptions =
    date.getFullYear() === now.getFullYear()
      ? { month: "short", day: "numeric" }
      : { month: "short", day: "numeric", year: "numeric" };

  return new Intl.DateTimeFormat("en-US", options).format(date);
}

function readMetadataString(metadata: unknown, keys: string[]): string | null {
  if (!metadata || typeof metadata !== "object") {
    return null;
  }

  const record = metadata as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function formatFallbackName(email: string | undefined): string {
  if (!email) {
    return "You";
  }

  const [localPart] = email.split("@");
  const cleaned = localPart.replace(/[._-]+/g, " ").trim();
  if (!cleaned) {
    return "You";
  }

  return cleaned
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getUserDisplayName(user: TrustedAuthUser): string {
  return user.name ?? readMetadataString(user.user_metadata, ["name", "full_name", "display_name"]) ?? formatFallbackName(user.email);
}

function getUserInitials(name: string): string {
  const parts = name
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) {
    return "Y";
  }

  const initials = parts.slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join("");
  return initials || "Y";
}

function fileTone(index: number): string {
  const tones = [
    "border-indigo-200 bg-indigo-50 text-indigo-500",
    "border-stone-200 bg-stone-50 text-stone-500",
    "border-orange-200 bg-orange-50 text-orange-500",
    "border-teal-200 bg-teal-50 text-teal-500"
  ];

  return tones[index % tones.length] ?? tones[0];
}

function getSingleParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }

  return value ?? "";
}

function getProjectDetailView(view: string | string[] | undefined): ProjectDetailView {
  return getSingleParam(view) === "matrix" ? "matrix" : "home";
}

function ProjectDocumentRow({
  document,
  isActive,
  projectId
}: {
  document: ProjectDocumentListItem;
  isActive: boolean;
  projectId: string;
}): JSX.Element {
  return (
    <div
      role="listitem"
      aria-current={isActive ? "page" : undefined}
      className="group relative grid min-h-[72px] grid-cols-[minmax(0,1fr)_32px] items-center gap-4 border-b border-[#ddddda] px-3 py-3 text-left transition before:pointer-events-none before:absolute before:-top-px before:left-0 before:right-0 before:hidden before:h-px before:bg-[#f3f3f2] hover:z-10 hover:rounded-[10px] hover:border-transparent hover:bg-[#f3f3f2] hover:before:block focus-within:z-10 focus-within:rounded-[10px] focus-within:border-transparent focus-within:bg-[#f3f3f2] focus-within:before:block"
    >
      <DocumentIntentLink
        href={`/dashboard/documents/${document.id}`}
        aria-label={`Open ${document.displayName}`}
        aria-current={isActive ? "page" : undefined}
        className="min-w-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
      >
        <span className="block truncate text-[15px] font-normal leading-5 text-[#111]">{document.displayName}</span>
        <span className="mt-1 block truncate text-[14px] font-normal leading-5 text-[#777]">
          Updated {formatDocumentActivityTime(document.updatedAt)}
        </span>
      </DocumentIntentLink>
      <ProjectDocumentMembershipActions
        documentId={document.id}
        documentName={document.displayName}
        projectId={projectId}
      />
    </div>
  );
}

function EmptyDocuments({
  defaultProjectId,
  projectName,
  projectOptions
}: {
  defaultProjectId: string;
  projectName: string;
  projectOptions: ProjectOption[];
}): JSX.Element {
  return (
    <div className="flex min-h-[300px] flex-col items-center justify-center px-6 py-12 text-center">
      <svg className="h-[86px] w-[86px] text-[#171717]" viewBox="0 0 86 86" fill="none" aria-hidden="true">
        <path d="M22.5 35.5H44.5V57.5H22.5V35.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <path d="M26.5 15.5H48.5V37.5H26.5V15.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <path d="M52.5 15.5L68.5 42.5H36.5L52.5 15.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="55.5" cy="49.5" r="14" stroke="currentColor" strokeWidth="2" />
        <path
          d="M44.2 68.5H51.8C57.3 68.5 60.9 64.9 60.9 59.4V47.4C60.9 45.9 59.7 44.7 58.2 44.7C56.7 44.7 55.5 45.9 55.5 47.4V55.4V45.8C55.5 44.2 54.2 42.9 52.6 42.9C51 42.9 49.7 44.2 49.7 45.8V55.4V44.7C49.7 43.1 48.4 41.8 46.8 41.8C45.2 41.8 43.9 43.1 43.9 44.7V55.4V48.6C43.9 47.1 42.7 45.9 41.2 45.9C39.7 45.9 38.5 47.1 38.5 48.6V61.2L35.3 58C34.3 57 32.6 57 31.6 58C30.6 59 30.6 60.7 31.6 61.7L37.7 67.8C39.2 69.3 41.2 68.5 44.2 68.5Z"
          fill="white"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <h2 className="mt-5 text-[15px] font-semibold leading-5 text-[#555]">Add source documents</h2>
      <p className="mt-4 max-w-[360px] text-sm leading-[17px] text-[#777]">
        Add source documents, run extraction, and build a reviewable project history from your files.
      </p>
      <UploadDocumentsDialog
        allowMultiple
        buttonClassName="mt-5 inline-flex h-8 items-center justify-center rounded-lg border border-[#e5e5e5] bg-white px-4 text-sm font-semibold text-[#111] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition hover:bg-[#fafafa] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
        buttonLabel="Add documents"
        dialogTitle="Upload files"
        mode="project"
        projectId={defaultProjectId}
        projectName={projectName}
        projectOptions={projectOptions}
        showButtonIcon={false}
      />
    </div>
  );
}

function CollaboratorGroup({ user }: { user: TrustedAuthUser }): JSX.Element {
  const displayName = getUserDisplayName(user);
  const initials = getUserInitials(displayName);

  return (
    <div
      className="group inline-flex h-8 items-center"
      aria-label="Project collaborators"
    >
      <div className="flex items-center -space-x-2">
        <span
          className="relative z-30 inline-flex h-6 w-6 items-center justify-center rounded-full ring-2 ring-[#f7f6f3]"
          aria-hidden="true"
          style={{ background: "linear-gradient(135deg, #7f2f29 0%, #e1784f 45%, #f4c38f 100%)" }}
        >
          <span className="text-[9px] font-semibold leading-none text-white">{initials}</span>
        </span>
        <span
          className="relative z-20 inline-flex h-6 w-6 rounded-full ring-2 ring-[#f7f6f3]"
          aria-hidden="true"
          style={{ background: "radial-gradient(circle at 38% 32%, #eee4dc 0 18%, #86756b 42%, #242220 100%)" }}
        />
        <span
          className="relative z-10 inline-flex h-6 w-6 rounded-full ring-2 ring-[#f7f6f3]"
          aria-hidden="true"
          style={{ background: "radial-gradient(circle at 58% 30%, #eadfff 0 16%, #7b6998 45%, #26222d 100%)" }}
        />
        <button
          type="button"
          className="relative z-0 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#111111] text-white ring-2 ring-[#f7f6f3] transition hover:bg-[#2a2a2a] focus:outline-none focus-visible:z-40 focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 focus-visible:ring-offset-white"
          aria-label="Invite collaborators"
        >
          <UserPlus className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function SourcesPanel({
  defaultProjectId,
  documents,
  projectName,
  projectOptions,
  totalCount,
  totalCountExact
}: {
  defaultProjectId: string;
  documents: ProjectDocumentListItem[];
  projectName: string;
  projectOptions: ProjectOption[];
  totalCount: number;
  totalCountExact: boolean;
}): JSX.Element {
  const sources = documents.slice(0, 4);
  const sourceCountLabel = `${totalCount.toLocaleString("en-US")}${totalCountExact ? "" : "+"}`;

  return (
    <section aria-labelledby="project-sources-title">
      <div className="flex items-center justify-between gap-4 px-6 pb-[14px] pt-[21px]">
        <h2 id="project-sources-title" className="text-[15px] font-medium leading-5 text-[#20201f]">
          Sources
        </h2>
        {sources.length === 0 ? (
          <UploadDocumentsDialog
            allowMultiple
            buttonClassName="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#2f2f2e] transition hover:bg-[#eeeeec] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b8b88]"
            buttonLabel="Add project sources"
            buttonLabelClassName="sr-only"
            dialogTitle="Upload files"
            mode="project"
            projectId={defaultProjectId}
            projectName={projectName}
            projectOptions={projectOptions}
            showButtonIcon
          />
        ) : null}
      </div>

      <div className="mx-6 mb-[21px] flex min-h-[160px] items-center justify-center rounded-[14px] bg-[#f8f7f5] px-6 py-6 text-center">
        {sources.length > 0 ? (
          <div className="w-full space-y-2 text-left">
            <p className="mb-3 text-xs font-medium text-[#8b8b88]">
              {sourceCountLabel} {totalCount === 1 && totalCountExact ? "source" : "sources"}
            </p>
            {sources.map((document, index) => (
              <DocumentIntentLink
                key={document.id}
                href={`/dashboard/documents/${document.id}`}
                className="flex min-w-0 items-center gap-3 rounded-lg px-2 py-2 text-sm transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b8b88]"
              >
                <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${fileTone(index)}`}>
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[#2b2b2a]">{document.fileName}</span>
                  <span className="mt-0.5 block truncate text-xs text-[#8b8b88]">{document.displayName}</span>
                </span>
              </DocumentIntentLink>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <Image
              src="/project-files-empty-state.png"
              alt=""
              width={105}
              height={56}
              aria-hidden="true"
              className="h-14 w-[105px]"
              priority
            />
            <p className="mt-3 max-w-[230px] text-[13px] leading-[19px] text-[#62625e]">
              Add PDFs, documents, or other source text to reference in this project.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function isProjectDocumentChecklistReady(document: ProjectDocumentListItem): boolean {
  const progress = document.processingState.progress;

  return document.status === "EXTRACTED" && progress.totalChunks > 0 && progress.indexedChunks === progress.totalChunks;
}

function ProjectRightPane({
  defaultProjectId,
  documents,
  projectChecklistRuns,
  projectName,
  projectOptions,
  showOperationalTelemetry,
  totalCount,
  totalCountExact
}: {
  defaultProjectId: string;
  documents: ProjectDocumentListItem[];
  projectChecklistRuns: ProjectChecklistRunDetails[];
  projectName: string;
  projectOptions: ProjectOption[];
  showOperationalTelemetry: boolean;
  totalCount: number;
  totalCountExact: boolean;
}): JSX.Element {
  const notReadyDocumentCount = documents.filter((document) => !isProjectDocumentChecklistReady(document)).length;

  return (
    <aside className="space-y-4 lg:sticky lg:top-20 lg:mt-[41px] lg:self-start" aria-label="Project tools">
      <ProjectChecklistRunPanel
        documentCount={totalCount}
        initialRuns={projectChecklistRuns}
        notReadyDocumentCount={notReadyDocumentCount}
        projectId={defaultProjectId}
        refreshOnMount={false}
        showOperationalTelemetry={showOperationalTelemetry}
        sourcesPanel={(
          <SourcesPanel
            defaultProjectId={defaultProjectId}
            documents={documents}
            projectName={projectName}
            projectOptions={projectOptions}
            totalCount={totalCount}
            totalCountExact={totalCountExact}
          />
        )}
      />
    </aside>
  );
}

function DocumentLoadingRow({ isActive }: { isActive: boolean }): JSX.Element {
  return (
    <div
      className={[
        "grid min-h-[72px] grid-cols-[minmax(0,1fr)_32px] items-center gap-4 px-3 py-3",
        isActive ? "rounded-xl bg-[#f3f3f2]" : "border-b border-[#ddddda]"
      ].join(" ")}
    >
      <span className="min-w-0">
        <span className="block h-4 w-full max-w-[320px] animate-pulse rounded bg-[#eceae5]" />
        <span className="mt-2 block h-3.5 w-32 animate-pulse rounded bg-[#eceae5]" />
      </span>
      <span aria-hidden="true" />
    </div>
  );
}

function ProjectDocumentsFallback(): JSX.Element {
  return (
    <section id="project-documents" className="mt-[30px] min-w-0" aria-labelledby="project-documents-title">
      <h2 id="project-documents-title" className="sr-only">
        Documents
      </h2>
      <div role="status" aria-label="Loading project documents">
        {["one", "two", "three", "four", "five"].map((row, index) => (
          <DocumentLoadingRow key={row} isActive={index === 0} />
        ))}
      </div>
    </section>
  );
}

function ProjectDataUnavailableState(): JSX.Element {
  return (
    <section className="mt-[30px] flex min-h-[260px] items-center justify-center rounded-[10px] border border-[#eceae6] bg-[#faf9f7] px-6 py-10 text-center">
      <div className="max-w-[360px]">
        <h2 className="text-[15px] font-semibold leading-5 text-[#343431]">Project data is temporarily unavailable</h2>
        <p className="mt-3 text-sm leading-5 text-[#686762]">
          The database connection is not responding. Refresh in a moment; your project has not been changed.
        </p>
      </div>
    </section>
  );
}

function ProjectToolsUnavailableState(): JSX.Element {
  return (
    <aside className="space-y-4 lg:sticky lg:top-20 lg:mt-[41px] lg:self-start" aria-label="Project tools temporarily unavailable">
      <div className="rounded-[14px] border border-[#d8d7d4] bg-white px-6 py-6 text-[#20201f]">
        <h2 className="text-[15px] font-semibold leading-5 text-[#343431]">Project tools are temporarily unavailable</h2>
        <p className="mt-3 text-sm leading-5 text-[#686762]">
          The database connection is not responding. Refresh in a moment; no project data has been changed.
        </p>
      </div>
    </aside>
  );
}

function ProjectMatrixUnavailableState({ projectName }: { projectName: string }): JSX.Element {
  return (
    <section className="mt-8 min-w-0 text-[#171717]" aria-label={`${projectName} matrix temporarily unavailable`}>
      <div className="rounded-[10px] border border-[#eceae6] bg-[#faf9f7] px-6 py-10 text-center">
        <h2 className="text-[15px] font-semibold leading-5 text-[#343431]">Matrix is temporarily unavailable</h2>
        <p className="mt-3 text-sm leading-5 text-[#686762]">
          The database connection is not responding. Refresh in a moment; your matrix has not been changed.
        </p>
      </div>
    </section>
  );
}

function ProjectRightPaneFallback(): JSX.Element {
  return (
    <aside className="space-y-4 lg:sticky lg:top-20 lg:mt-[41px] lg:self-start" aria-label="Loading project tools">
      <div className="overflow-hidden rounded-[14px] border border-[#d8d7d4] bg-white text-[#20201f]">
        <div className="border-b border-[#e7e5df] px-6 py-5">
          <div className="h-5 w-36 animate-pulse rounded bg-[#eceae5]" />
          <div className="mt-3 h-9 w-full animate-pulse rounded-lg bg-[#eceae5]" />
        </div>
        <div className="flex items-center justify-between gap-4 px-6 pb-[14px] pt-[21px]">
          <div className="h-5 w-16 animate-pulse rounded bg-[#eceae5]" />
          <span className="h-7 w-7 rounded-md bg-[#f1f0ed]" />
        </div>
        <div className="mx-6 mb-[21px] flex min-h-[160px] flex-col justify-center rounded-[14px] bg-[#f8f7f5] px-6 py-6">
          <div className="h-3.5 w-24 animate-pulse rounded bg-[#eceae5]" />
          <div className="mt-4 space-y-3">
            <div className="h-4 w-full animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-[88%] animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-[72%] animate-pulse rounded bg-[#eceae5]" />
          </div>
        </div>
      </div>
    </aside>
  );
}

function ProjectMatrixFallback({ projectName }: { projectName: string }): JSX.Element {
  return (
    <section className="mt-8 min-w-0 text-[#171717]" aria-label={`${projectName} matrix loading`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="h-5 w-32 animate-pulse rounded bg-[#eceae5]" />
          <div className="mt-2 h-4 w-56 animate-pulse rounded bg-[#eceae5]" />
        </div>
        <div className="h-8 w-36 animate-pulse rounded-lg bg-[#eceae5]" />
      </div>
      <div className="mt-5 overflow-hidden rounded-xl border border-[#e4e2dc]">
        {["one", "two", "three", "four"].map((row) => (
          <div key={row} className="grid grid-cols-[180px_repeat(3,minmax(140px,1fr))] gap-3 border-b border-[#efede8] px-4 py-3 last:border-b-0">
            <div className="h-4 w-32 animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#eceae5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#eceae5]" />
          </div>
        ))}
      </div>
    </section>
  );
}

async function ProjectDocumentsPanel({
  documentListPromise,
  projectId,
  projectName,
  projectOptionsPromise
}: {
  documentListPromise: Promise<ProjectDocumentSummaryList>;
  projectId: string;
  projectName: string;
  projectOptionsPromise: Promise<ProjectOption[]>;
}): Promise<JSX.Element> {
  let documentList: ProjectDocumentSummaryList;
  let projectOptions: ProjectOption[];
  try {
    [documentList, projectOptions] = await Promise.all([documentListPromise, projectOptionsPromise]);
  } catch (error) {
    if (!isTransientDatabaseError(error)) {
      throw error;
    }

    logServerError("Project document panel temporarily unavailable.", error, { route: "project_detail", projectId });
    return <ProjectDataUnavailableState />;
  }

  const documents = documentList.documents;
  const documentDetailHrefs = documents.map((document) => `/dashboard/documents/${document.id}`);

  return (
    <section id="project-documents" className="mt-[30px] min-w-0" aria-labelledby="project-documents-title">
      <DocumentRoutePrefetcher hrefs={documentDetailHrefs} />
      <h2 id="project-documents-title" className="sr-only">
        Documents
      </h2>

      {documents.length > 0 ? (
        <div role="list" aria-label={`${projectName} documents`}>
          {documents.map((document, index) => (
            <ProjectDocumentRow key={document.id} document={document} isActive={index === 0} projectId={projectId} />
          ))}
        </div>
      ) : (
        <EmptyDocuments defaultProjectId={projectId} projectName={projectName} projectOptions={projectOptions} />
      )}
    </section>
  );
}

async function ProjectMatrixPanel({
  matrixPromise,
  projectId,
  projectName
}: {
  matrixPromise: Promise<ProjectMatrixData>;
  projectId: string;
  projectName: string;
}): Promise<JSX.Element> {
  let matrix: ProjectMatrixData;
  try {
    matrix = await matrixPromise;
  } catch (error) {
    if (!isTransientDatabaseError(error)) {
      throw error;
    }

    logServerError("Project matrix temporarily unavailable.", error, { route: "project_detail", projectId });
    return <ProjectMatrixUnavailableState projectName={projectName} />;
  }

  return <ProjectMatrixView projectId={projectId} projectName={projectName} initialMatrixData={matrix} refreshOnMount={false} />;
}

async function ProjectRightPaneData({
  documentListPromise,
  projectChecklistRunsPromise,
  projectId,
  projectName,
  projectOptionsPromise,
  showOperationalTelemetry
}: {
  documentListPromise: Promise<ProjectDocumentSummaryList>;
  projectChecklistRunsPromise: Promise<ProjectChecklistRunDetails[]>;
  projectId: string;
  projectName: string;
  projectOptionsPromise: Promise<ProjectOption[]>;
  showOperationalTelemetry: boolean;
}): Promise<JSX.Element> {
  let documentList: ProjectDocumentSummaryList;
  let projectOptions: ProjectOption[];
  let projectChecklistRuns: ProjectChecklistRunDetails[];
  try {
    [documentList, projectOptions, projectChecklistRuns] = await Promise.all([
      documentListPromise,
      projectOptionsPromise,
      projectChecklistRunsPromise
    ]);
  } catch (error) {
    if (!isTransientDatabaseError(error)) {
      throw error;
    }

    logServerError("Project right pane temporarily unavailable.", error, { route: "project_detail", projectId });
    return <ProjectToolsUnavailableState />;
  }

  return (
    <ProjectRightPane
      defaultProjectId={projectId}
      documents={documentList.documents}
      projectChecklistRuns={projectChecklistRuns}
      projectName={projectName}
      projectOptions={projectOptions}
      showOperationalTelemetry={showOperationalTelemetry}
      totalCount={documentList.totalCount}
      totalCountExact={documentList.totalCountExact}
    />
  );
}

export default async function ProjectDetailPage({ params, searchParams }: ProjectDetailPageProps): Promise<JSX.Element> {
  const [user, resolvedParams, resolvedSearchParams] = await Promise.all([getCurrentUser(), params, searchParams]);
  const { projectId } = resolvedParams;
  const { view } = resolvedSearchParams;
  const activeView = getProjectDetailView(view);
  if (!user) {
    redirect("/auth?mode=login");
  }

  const project = await (async () => {
    try {
      return await withTransientDatabaseRetry(() => getOwnedProject(projectId, user.id), PROJECT_DETAIL_DATABASE_RETRY_OPTIONS);
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") {
        notFound();
      }

      if (isTransientDatabaseError(error)) {
        logServerError("Project detail temporarily unavailable.", error, { route: "project_detail", projectId });
        return null;
      }

      throw error;
    }
  })();

  if (!project) {
    return (
      <main className="min-h-screen bg-white text-[#171717]" aria-label="Project temporarily unavailable">
        <div className="mx-auto flex min-h-screen w-full max-w-[1280px] flex-col px-[55px] pb-10 pt-20 max-md:px-5">
          <ProjectDataUnavailableState />
        </div>
      </main>
    );
  }

  const documentListPromise = withTransientDatabaseRetry(() => listProjectDocumentSummariesForUser(user.id, project.id, {
    take: PROJECT_DOCUMENT_TAKE,
    includeTotalCount: false
  }), PROJECT_DETAIL_DATABASE_RETRY_OPTIONS);
  const projectOptionsPromise = withTransientDatabaseRetry(() => listProjectOptionsForUser(user.id), PROJECT_DETAIL_DATABASE_RETRY_OPTIONS);
  const projectChecklistRunsPromise = withTransientDatabaseRetry(() => listProjectChecklistRunsForOwnedProject({
    projectId: project.id,
    userId: user.id
  }), PROJECT_DETAIL_DATABASE_RETRY_OPTIONS);
  const matrixPromise = activeView === "matrix"
    ? withTransientDatabaseRetry(() => getProjectMatrixData({
        projectId: project.id,
        userId: user.id
      }), PROJECT_DETAIL_DATABASE_RETRY_OPTIONS)
    : null;
  const description = project.description?.trim() || DEFAULT_PROJECT_DESCRIPTION;
  const showOperationalTelemetry = isAppAdmin(user);

  return (
    <main className="min-h-screen bg-white text-[#171717]" aria-label={`${project.name} project`}>
      <div className="mx-auto flex min-h-screen w-full max-w-[1280px] flex-col px-[55px] pb-10 pt-20 max-md:px-5">
        <ProjectViewLayout
          initialView={activeView}
          main={(
            <div className="min-w-0">
              <RouteIntentLink
                href="/dashboard/projects"
                className="inline-flex items-center gap-1.5 text-[14px] leading-5 text-[#4c4c49] transition hover:text-[#171717] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                All projects
              </RouteIntentLink>

              <header className="mt-[27px]">
                <ProjectHeaderNavigation activeView={activeView} projectId={project.id} />
                <div className="flex items-start justify-between gap-6">
                  <h1 className="font-serif text-[28px] font-normal leading-8 tracking-[-0.015em] text-[#333330]">
                    {project.name}
                  </h1>

                  <div className="flex shrink-0 items-center gap-2 pt-1">
                    <CollaboratorGroup user={user} />
                    <ProjectCardActions
                      project={{
                        id: project.id,
                        name: project.name,
                        description: project.description
                      }}
                      variant="inline"
                    />
                  </div>
                </div>

                <p className="mt-2 line-clamp-2 w-full text-[15px] leading-[22px] text-[#343431]">
                  {description}
                </p>
                <Link
                  href={`/dashboard/projects/${project.id}`}
                  className="mt-1 inline-flex text-[13px] leading-5 text-[#77736d] underline decoration-[#cbc7bf] underline-offset-2 transition hover:text-[#333330] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
                >
                  Show more
                </Link>
              </header>

              <ProjectViewPanels
                initialView={activeView}
                matrix={(
                  matrixPromise ? (
                    <Suspense fallback={<ProjectMatrixFallback projectName={project.name} />}>
                      <ProjectMatrixPanel matrixPromise={matrixPromise} projectId={project.id} projectName={project.name} />
                    </Suspense>
                  ) : (
                    <ProjectMatrixDeferredView projectId={project.id} projectName={project.name} />
                  )
                )}
                home={(
                  <Suspense fallback={<ProjectDocumentsFallback />}>
                    <ProjectDocumentsPanel
                      documentListPromise={documentListPromise}
                      projectId={project.id}
                      projectName={project.name}
                      projectOptionsPromise={projectOptionsPromise}
                    />
                  </Suspense>
                )}
              />
            </div>
          )}
          side={(
            <Suspense fallback={<ProjectRightPaneFallback />}>
              <ProjectRightPaneData
                documentListPromise={documentListPromise}
                projectChecklistRunsPromise={projectChecklistRunsPromise}
                projectId={project.id}
                projectName={project.name}
                projectOptionsPromise={projectOptionsPromise}
                showOperationalTelemetry={showOperationalTelemetry}
              />
            </Suspense>
          )}
        />
      </div>
    </main>
  );
}
