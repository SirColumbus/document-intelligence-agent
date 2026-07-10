import { redirect } from "next/navigation";
import { Grid2X2, List } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { CreateProjectDialog } from "@/components/create-project-dialog";
import { ProjectCardActions } from "@/components/project-card-actions";
import { ProjectFilterBar } from "@/components/project-filter-bar";
import { RouteIntentLink } from "@/components/route-intent-link";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isTransientDatabaseError, withTransientDatabaseRetry } from "@/lib/server/database-errors";
import { logServerError } from "@/lib/server/logger";
import { listProjectSummariesForUser, type ProjectSortFilter } from "@/lib/services/project-service";
import type { ProjectSummary } from "@/types/api";

export const dynamic = "force-dynamic";
export const unstable_dynamicStaleTime = 300;

const PROJECTS_PAGE_SIZE = 100;
const DEFAULT_PROJECT_DESCRIPTION =
  "Projects help organize your work and leverage knowledge across multiple documents. Upload docs, code, and files to create themed collections that stay grounded, cited, and reviewable.";

type ProjectsPageProps = {
  searchParams: Promise<{
    q?: string | string[];
    sort?: string | string[];
  }>;
};

function getSingleParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }

  return value ?? "";
}

function isProjectSortFilter(value: string): value is ProjectSortFilter {
  return value === "updated" || value === "created";
}

function formatRelativeUpdatedTime(value: string): string {
  const updatedAt = new Date(value).getTime();

  if (!Number.isFinite(updatedAt)) {
    return "Updated recently";
  }

  const elapsedMs = Math.max(0, Date.now() - updatedAt);

  if (elapsedMs < 60 * 1000) {
    return "Updated just now";
  }

  const minutes = Math.floor(elapsedMs / (60 * 1000));
  if (minutes < 60) {
    return `Updated ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `Updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `Updated ${days} ${days === 1 ? "day" : "days"} ago`;
  }

  const months = Math.floor(days / 30);
  if (months < 12) {
    return `Updated ${months} ${months === 1 ? "month" : "months"} ago`;
  }

  const years = Math.floor(days / 365);
  return `Updated ${years} ${years === 1 ? "year" : "years"} ago`;
}

function ViewToggle(): JSX.Element {
  return (
    <div className="inline-flex h-[30px] items-center rounded-[5px] border border-[#d8d8d8] bg-white p-[2px] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" aria-label="Project view">
      <button
        type="button"
        className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] bg-[#f2f2f2] text-[#333333] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
        aria-label="Grid view"
      >
        <Grid2X2 className="h-[14px] w-[14px]" strokeWidth={1.8} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] text-[#333333] transition hover:bg-[#f6f6f6] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
        aria-label="List view"
      >
        <List className="h-[14px] w-[14px]" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
}

function ProjectCard({ project }: { project: ProjectSummary }): JSX.Element {
  const description = project.description?.trim() || DEFAULT_PROJECT_DESCRIPTION;

  return (
    <article
      role="listitem"
      aria-labelledby={`project-${project.id}-title`}
      className="group relative flex h-[160px] min-w-0 flex-col rounded-[10px] border border-[#e4e4e4] bg-[#FCFCFB] px-4 py-[15px] text-left shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-white"
    >
      <ProjectCardActions project={{ id: project.id, name: project.name, description: project.description }} />
      <RouteIntentLink
        href={`/dashboard/projects/${project.id}`}
        aria-label={`Open ${project.name}`}
        className="flex min-h-0 flex-1 flex-col rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
      >
        <h3 id={`project-${project.id}-title`} className="truncate pr-10 text-sm font-semibold leading-5 text-[#191919]">
          {project.name}
        </h3>
        <p className="mt-[15px] line-clamp-3 text-sm leading-5 text-[#5f5f5f]">{description}</p>
        <p className="mt-auto pt-3 text-sm leading-5 text-[#8f8f8f]">{formatRelativeUpdatedTime(project.updatedAt)}</p>
      </RouteIntentLink>
    </article>
  );
}

function ProjectTiles({ projects }: { projects: ProjectSummary[] }): JSX.Element {
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,404px),404px))] justify-start gap-3"
      role="list"
      aria-label="All projects"
    >
      {projects.map((project) => (
        <ProjectCard key={project.id} project={project} />
      ))}
    </div>
  );
}

function ProjectCardSkeleton({ id }: { id: string }): JSX.Element {
  return (
    <div
      key={id}
      className="flex h-[160px] min-w-0 flex-col rounded-[10px] border border-[#e4e4e4] bg-[#FCFCFB] px-4 py-[15px]"
    >
      <div className="h-5 w-40 animate-pulse rounded bg-[#eeeeee]" />
      <div className="mt-[18px] h-4 w-full animate-pulse rounded bg-[#eeeeee]" />
      <div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-[#eeeeee]" />
      <div className="mt-auto h-4 w-28 animate-pulse rounded bg-[#eeeeee]" />
    </div>
  );
}

function ProjectResultsSection({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="mt-12">
      <section aria-labelledby="all-projects-title">
        <div className="mb-[16px] flex items-center justify-between gap-4">
          <h2 id="all-projects-title" className="text-[13px] font-semibold leading-none text-[#151515]">
            All Projects
          </h2>
          <ViewToggle />
        </div>
        {children}
      </section>
    </div>
  );
}

function ProjectResultsFallback(): JSX.Element {
  return (
    <ProjectResultsSection>
      <div
        role="status"
        aria-label="Loading projects"
        className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,404px),404px))] justify-start gap-3"
      >
        {["one", "two", "three", "four", "five", "six"].map((id) => (
          <ProjectCardSkeleton key={id} id={id} />
        ))}
      </div>
    </ProjectResultsSection>
  );
}

function ProjectDataUnavailableState(): JSX.Element {
  return (
    <div className="flex min-h-[220px] items-center justify-center rounded-[10px] border border-[#eceae6] bg-[#faf9f7] px-6 py-10 text-center">
      <div className="max-w-[360px]">
        <h3 className="text-[15px] font-semibold leading-5 text-[#343431]">Projects are temporarily unavailable</h3>
        <p className="mt-3 text-sm leading-5 text-[#686762]">
          The database connection is not responding. Refresh in a moment; your projects have not been changed.
        </p>
      </div>
    </div>
  );
}

export async function ProjectResults({
  query,
  sort,
  userId
}: {
  query: string;
  sort: ProjectSortFilter;
  userId: string;
}): Promise<JSX.Element> {
  let projectList: Awaited<ReturnType<typeof listProjectSummariesForUser>>;
  try {
    projectList = await withTransientDatabaseRetry(() => listProjectSummariesForUser(userId, {
      query,
      sortBy: sort,
      take: PROJECTS_PAGE_SIZE,
      includeTotalCount: false
    }), {
      attempts: 3,
      delayMs: 250
    });
  } catch (error) {
    if (!isTransientDatabaseError(error)) {
      throw error;
    }

    logServerError("Project list temporarily unavailable.", error, { route: "dashboard_projects" });
    return (
      <ProjectResultsSection>
        <ProjectDataUnavailableState />
      </ProjectResultsSection>
    );
  }

  return (
    <ProjectResultsSection>
      {projectList.projects.length > 0 ? <ProjectTiles projects={projectList.projects} /> : <EmptyProjectState />}
    </ProjectResultsSection>
  );
}

function EmptyProjectState(): JSX.Element {
  return (
    <div className="flex min-h-[337px] items-center justify-center px-6 py-12 text-center">
      <div className="flex w-full max-w-[360px] flex-col items-center">
        <svg className="h-[86px] w-[86px] text-[#555]" viewBox="0 0 86 86" fill="none" aria-hidden="true">
          <path d="M22.5 14.5H44.5V36.5H22.5V14.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path d="M44.5 14.5H65.5V35.5H44.5V14.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path d="M22.5 36.5H43.5V58.5H22.5V36.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path d="M51.5 42.5H72.5V63.5H51.5V42.5Z" fill="white" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path
            d="M60.1 72.5H67.7C73.2 72.5 76.8 68.9 76.8 63.4V51.4C76.8 49.9 75.6 48.7 74.1 48.7C72.6 48.7 71.4 49.9 71.4 51.4V59.4V49.8C71.4 48.2 70.1 46.9 68.5 46.9C66.9 46.9 65.6 48.2 65.6 49.8V59.4V48.7C65.6 47.1 64.3 45.8 62.7 45.8C61.1 45.8 59.8 47.1 59.8 48.7V59.4V52.6C59.8 51.1 58.6 49.9 57.1 49.9C55.6 49.9 54.4 51.1 54.4 52.6V65.2L51.2 62C50.2 61 48.5 61 47.5 62C46.5 63 46.5 64.7 47.5 65.7L53.6 71.8C55.1 73.3 57.1 72.5 60.1 72.5Z"
            fill="white"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <h3 className="mt-5 text-[15px] font-semibold leading-5 text-[#555]">Looking to start a project?</h3>
        <p className="mt-4 max-w-[310px] text-sm leading-[17px] text-[#777]">
          Upload source documents and keep matrix work organized in one space.
        </p>
        <CreateProjectDialog
          buttonClassName="mt-5 inline-flex h-8 items-center justify-center rounded-lg border border-[#e5e5e5] bg-white px-4 text-sm font-semibold text-[#111] shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition hover:bg-[#fafafa] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
          buttonLabel="New project"
          showButtonIcon={false}
        />
      </div>
    </div>
  );
}

export default async function ProjectsPage({ searchParams }: ProjectsPageProps): Promise<JSX.Element> {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  if (!user) {
    redirect("/auth?mode=login");
  }

  const { q, sort: sortParam } = params;
  const query = getSingleParam(q);
  const sortCandidate = getSingleParam(sortParam);
  const sort = isProjectSortFilter(sortCandidate) ? sortCandidate : "updated";

  return (
    <main className="min-h-screen bg-white text-[#171717]" aria-label="Projects and Libraries">
      <section className="px-[55px] pb-10 pt-7 max-md:px-5">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h1 className="text-[25px] font-semibold leading-[1.15] tracking-[-0.015em] text-[#171717]">Projects</h1>
            <p className="mt-3 text-sm leading-none text-[#8a8a8a]">Create and manage project libraries.</p>
          </div>
          <CreateProjectDialog
            buttonClassName="inline-flex h-8 shrink-0 items-center justify-center rounded-lg bg-[#111] px-4 text-sm font-semibold text-white transition hover:bg-[#2a2a2a] focus:outline-none focus:ring-2 focus:ring-[#777]"
            buttonLabel="New project"
            showButtonIcon={false}
          />
        </div>

        <ProjectFilterBar query={query} sort={sort} />

        <Suspense key={`${query}:${sort}`} fallback={<ProjectResultsFallback />}>
          <ProjectResults query={query} sort={sort} userId={user.id} />
        </Suspense>
      </section>
    </main>
  );
}
