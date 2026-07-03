import { Grid2X2, List } from "lucide-react";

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

export default function ProjectsLoading(): JSX.Element {
  return (
    <main className="min-h-screen bg-white text-[#171717]" aria-label="Loading projects">
      <section className="px-[55px] pb-10 pt-20 max-md:px-5">
        <div className="mx-auto w-full max-w-[1280px]">
          <div className="flex items-start justify-between gap-6">
            <div>
              <h1 className="text-[25px] font-semibold leading-[1.15] tracking-[-0.015em] text-[#171717]">Projects</h1>
              <p className="mt-3 text-sm leading-none text-[#8a8a8a]">Create and manage project libraries.</p>
            </div>
            <div className="h-8 w-[92px] rounded-lg bg-[#111] opacity-60" />
          </div>

          <div className="mt-[26px] flex items-center gap-3">
            <div className="h-9 w-[280px] animate-pulse rounded-lg bg-[#eeeeee]" />
            <div className="h-9 w-[96px] animate-pulse rounded-lg bg-[#eeeeee]" />
          </div>

          <div className="mt-12">
            <section aria-labelledby="loading-projects-title">
              <div className="mb-[16px] flex items-center justify-between gap-4">
                <h2 id="loading-projects-title" className="text-[13px] font-semibold leading-none text-[#151515]">
                  All Projects
                </h2>
                <div className="inline-flex h-[30px] items-center rounded-[5px] border border-[#d8d8d8] bg-white p-[2px] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" aria-label="Project view">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] bg-[#f2f2f2] text-[#333333]">
                    <Grid2X2 className="h-[14px] w-[14px]" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] text-[#333333]">
                    <List className="h-[14px] w-[14px]" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                </div>
              </div>
              <div
                role="status"
                aria-label="Loading projects"
                className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,404px),404px))] justify-start gap-3"
              >
                {["one", "two", "three", "four", "five", "six"].map((id) => (
                  <ProjectCardSkeleton key={id} id={id} />
                ))}
              </div>
            </section>
          </div>
        </div>
      </section>
    </main>
  );
}
