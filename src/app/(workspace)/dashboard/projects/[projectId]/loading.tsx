import { ArrowLeft, MoreVertical } from "lucide-react";

function Skeleton({ className }: { className: string }): JSX.Element {
  return <span className={`block animate-pulse rounded bg-[#eceae5] ${className}`} />;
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
        <Skeleton className="h-4 w-full max-w-[320px]" />
        <Skeleton className="mt-2 h-3.5 w-32" />
      </span>
      {isActive ? (
        <span className="flex h-8 w-8 items-center justify-center justify-self-end text-[#111]">
          <MoreVertical className="h-5 w-5" aria-hidden="true" />
        </span>
      ) : (
        <span aria-hidden="true" />
      )}
    </div>
  );
}

export default function ProjectDetailLoading(): JSX.Element {
  return (
    <main className="min-h-screen bg-white text-[#171717]" aria-label="Loading project">
      <div className="mx-auto flex min-h-screen w-full max-w-[1280px] flex-col px-[55px] pb-10 pt-20 max-md:px-5">
        <div className="grid flex-1 justify-center gap-12 lg:grid-cols-[minmax(0,710px)_minmax(320px,442px)] xl:grid-cols-[minmax(0,710px)_442px]">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[14px] leading-5 text-[#4c4c49]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              All projects
            </div>

            <header className="mt-[27px]">
              <nav className="mb-3 flex items-center gap-3 text-sm leading-5" aria-label="Loading project navigation">
                <span className="font-medium text-[#171717]">Home</span>
                <span className="font-medium text-[#8a8a8a]">Matrix</span>
              </nav>

              <div className="flex items-start justify-between gap-6">
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-8 w-full max-w-[360px]" />
                </div>
                <div className="flex shrink-0 items-center gap-2 pt-1">
                  <div className="flex items-center -space-x-2">
                    <span className="relative z-30 inline-flex h-6 w-6 rounded-full bg-[#e7ded8] ring-2 ring-[#f7f6f3]" />
                    <span className="relative z-20 inline-flex h-6 w-6 rounded-full bg-[#d7d0ca] ring-2 ring-[#f7f6f3]" />
                    <span className="relative z-10 inline-flex h-6 w-6 rounded-full bg-[#ded8ec] ring-2 ring-[#f7f6f3]" />
                  </div>
                  <span className="inline-flex h-7 w-7 rounded-md bg-[#f1f0ed]" />
                </div>
              </div>

              <div className="mt-3 space-y-2">
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-[76%]" />
              </div>
              <Skeleton className="mt-3 h-3.5 w-20" />
            </header>

            <section className="mt-[30px] min-w-0" aria-label="Loading project documents">
              <div>
                {Array.from({ length: 5 }, (_, index) => (
                  <DocumentLoadingRow key={index} isActive={index === 0} />
                ))}
              </div>
            </section>
          </div>

          <aside className="lg:sticky lg:top-20 lg:mt-[41px] lg:self-start" aria-label="Loading project files">
            <div className="overflow-hidden rounded-[14px] border border-[#d8d7d4] bg-white text-[#20201f]">
              <div className="flex items-center justify-between gap-4 px-6 pb-[14px] pt-[21px]">
                <Skeleton className="h-5 w-12" />
                <span className="h-7 w-7 rounded-md bg-[#f1f0ed]" />
              </div>

              <div className="mx-6 mb-[21px] flex min-h-[160px] flex-col justify-center rounded-[14px] bg-[#f8f7f5] px-6 py-6">
                <Skeleton className="h-3.5 w-24" />
                <div className="mt-4 space-y-3">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-[88%]" />
                  <Skeleton className="h-4 w-[72%]" />
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
