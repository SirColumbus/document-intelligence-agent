import { ChevronDown, FileText, Folder, Grid2X2, History, MoreHorizontal, Search, Share2, Upload, Zap } from "lucide-react";

function Skeleton({ className }: { className: string }): JSX.Element {
  return <span className={`block animate-pulse rounded bg-[#20232d] ${className}`} />;
}

function LoadingRow({ index }: { index: string }): JSX.Element {
  return (
    <tr className="h-[60px] border-b border-[#242733] last:border-b-0">
      <td className="px-4 align-middle font-mono text-[12px] text-[#686d78]">{index}</td>
      <td className="px-4 align-middle">
        <Skeleton className="h-3.5 w-full max-w-[210px]" />
        <Skeleton className="mt-1 h-3 w-20" />
      </td>
      <td className="px-4 align-middle">
        <Skeleton className="h-3 w-full max-w-[560px]" />
      </td>
      <td className="px-4 align-middle">
        <Skeleton className="h-[22px] w-20 rounded-full" />
      </td>
      <td className="px-4 align-middle">
        <div className="flex items-center gap-4">
          <Skeleton className="h-3 w-7" />
          <Skeleton className="h-[3px] w-11" />
        </div>
      </td>
    </tr>
  );
}

export default function DocumentDetailLoading(): JSX.Element {
  return (
    <main className="codex-review-ui fixed inset-0 z-50 overflow-hidden bg-[#090a0d] text-[#eceef4]">
      <div className="grid h-screen min-w-[1080px] grid-cols-[60px_232px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col items-center border-r border-[#252832] bg-[#0c0d11] px-[14px] py-5">
          <span className="flex h-[31px] w-[31px] items-center justify-center rounded-[8px] bg-[#3f74ff] font-serif text-[17px] font-semibold text-white">K</span>
          <nav className="mt-6 flex flex-1 flex-col items-center gap-4" aria-label="Primary loading">
            {[
              { label: "Review dashboard", icon: Grid2X2, active: true },
              { label: "Documents", icon: Folder, active: false },
              { label: "Automation", icon: Zap, active: false },
              { label: "History", icon: History, active: false }
            ].map((item) => {
              const Icon = item.icon;
              return (
                <span
                  key={item.label}
                  aria-label={item.label}
                  className={`flex h-8 w-8 items-center justify-center rounded-[8px] ${item.active ? "bg-[#122348] text-[#4b7cff]" : "text-[#8b909c]"}`}
                >
                  <Icon className="h-[17px] w-[17px]" aria-hidden="true" />
                </span>
              );
            })}
          </nav>
          <span className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#8b909c]">
            <MoreHorizontal className="h-[17px] w-[17px]" aria-hidden="true" />
          </span>
        </aside>

        <aside className="min-h-0 border-r border-[#252832] bg-[#090a0d] px-4 py-[22px]">
          <div className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#767b87]" aria-hidden="true" />
            <div className="h-8 w-full rounded-[6px] border border-[#252832] bg-[#161820] pl-9 pr-3 text-[12px] leading-8 text-[#80838d]">
              Search documents
            </div>
          </div>

          <nav className="mt-5 space-y-6 text-[13px]" aria-label="Documents loading">
            <section>
              <p className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-[#656a75]">Current document</p>
              <div className="space-y-1">
                <div className="flex h-[31px] w-full items-center gap-2 rounded-[6px] bg-[#122044] px-2 font-medium text-[#eef1f8]">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-[#4c7dff]" aria-hidden="true" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
            </section>
            <section>
              <p className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-[#656a75]">Status</p>
              <div className="space-y-1">
                <div className="flex h-[31px] w-full items-center gap-2 rounded-[6px] px-2 text-[#a0a4ad]">
                  <Skeleton className="h-3 w-24" />
                </div>
              </div>
            </section>
            <section>
              <p className="mb-3 px-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-[#656a75]">Checklist</p>
              <div className="space-y-1">
                <div className="flex h-[31px] w-full items-center gap-2 rounded-[6px] px-2 text-[#a0a4ad]">
                  <Grid2X2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
            </section>
          </nav>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-col bg-[#0d0e12]">
          <header className="flex h-[70px] shrink-0 items-center justify-between border-b border-[#252832] px-6">
            <div className="min-w-0">
              <p className="text-[11px] leading-4 text-[#626772]">Document workspace</p>
              <div className="mt-0.5 flex items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-[#c5c9d2]" aria-hidden="true" />
                <Skeleton className="h-4 w-[360px] max-w-full" />
                <span className="ml-3 hidden rounded-full border border-[#2a2d36] bg-[#1a1b22] px-3 py-1 text-[11px] text-[#b2b6c0] xl:inline">
                  Loading checklist
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#2a2d36] bg-[#15161d] px-3 text-[12px] font-medium text-[#f0f1f5]">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Export
              </span>
              <span className="inline-flex h-8 items-center gap-2 rounded-[6px] bg-[#477aff] px-3 text-[12px] font-medium text-white">
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                Share
              </span>
            </div>
          </header>

          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-6 py-4">
            <section className="rounded-[9px] border border-[#272a33] bg-[#14151b] px-4 py-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#152348] text-[#4c7dff]">
                  <Grid2X2 className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-3">
                    <h2 className="text-[14px] font-semibold text-[#f0f2f7]">Verification Agent</h2>
                    <span className="rounded-full bg-[#1b1c24] px-3 py-1 font-mono text-[11px] text-[#747985]">loading review</span>
                  </div>
                  <div className="mt-4 space-y-2">
                    <Skeleton className="h-3 w-full max-w-[1040px]" />
                    <Skeleton className="h-3 w-full max-w-[980px]" />
                    <Skeleton className="h-3 w-full max-w-[740px]" />
                  </div>
                </div>
                <ChevronDown className="mt-1 h-4 w-4 text-[#81858f]" aria-hidden="true" />
              </div>
            </section>

            <div className="mt-4 flex flex-wrap gap-2">
              {["all", "found", "risk", "review", "missing"].map((label, index) => (
                <span
                  key={label}
                  className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[12px] ${
                    index === 0 ? "border-[#4b78ff] bg-[#202638] text-[#f3f6ff]" : "border-[#272a33] bg-[#15161d] text-[#a5a7af]"
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#8b8f99]" aria-hidden="true" />
                  <Skeleton className={index === 0 ? "h-3 w-9" : "h-3 w-14"} />
                </span>
              ))}
            </div>

            <section className="mt-3 min-h-[635px] overflow-hidden rounded-[9px] border border-[#272a33] bg-[#121318]" aria-label="Loading checklist verification results">
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  <col className="w-[42px]" />
                  <col className="w-[29%]" />
                  <col />
                  <col className="w-[118px]" />
                  <col className="w-[120px]" />
                </colgroup>
                <thead>
                  <tr className="h-9 border-b border-[#262934] text-left font-mono text-[11px] uppercase tracking-[0.08em] text-[#686d78]">
                    <th className="px-4 font-medium">#</th>
                    <th className="px-4 font-medium">Checklist item</th>
                    <th className="px-4 font-medium">Finding</th>
                    <th className="px-4 font-medium">Status</th>
                    <th className="px-4 font-medium">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {["01", "02", "03", "04", "05", "06", "07", "08"].map((index) => (
                    <LoadingRow key={index} index={index} />
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </section>
      </div>
    </main>
  );
}
