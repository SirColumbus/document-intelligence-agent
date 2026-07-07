import { ChevronDown, Grid2X2, RefreshCw, Share2, Upload } from "lucide-react";

function Skeleton({ className }: { className: string }): JSX.Element {
  return <span className={`block animate-pulse rounded bg-[#e8e8e5] ${className}`} />;
}

function LoadingRow({ index }: { index: string }): JSX.Element {
  return (
    <tr className="h-[60px] border-b border-[#e0e0dc] last:border-b-0">
      <td className="px-4 align-middle font-mono text-[12px] text-[#7b7b76]">{index}</td>
      <td className="px-4 align-middle">
        <Skeleton className="h-3.5 w-full max-w-[220px]" />
        <Skeleton className="mt-2 h-3 w-28" />
      </td>
      <td className="px-4 align-middle">
        <Skeleton className="h-3 w-full max-w-[540px]" />
      </td>
      <td className="px-4 align-middle">
        <Skeleton className="h-6 w-20 rounded-full" />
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
    <main className="h-screen min-w-[1080px] overflow-hidden bg-white text-[#171717]" aria-label="Loading document workspace">
      <div className="grid h-full min-w-0 grid-cols-1">
        <section className="flex min-h-0 min-w-0 flex-col bg-white">
          <header className="flex h-[70px] shrink-0 items-center justify-between gap-6 border-b border-[#e0e0dc] px-6">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-3 text-[14px] leading-5">
                <Skeleton className="h-4 w-36 max-w-[280px]" />
                <span className="shrink-0 text-[#7b7b76]" aria-hidden="true">/</span>
                <Skeleton className="h-4 w-[360px] max-w-full" />
                <span className="hidden h-1 w-1 shrink-0 rounded-full bg-[#cfcfcb] xl:inline-block" aria-hidden="true" />
                <Skeleton className="hidden h-3 w-16 xl:block" />
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#d9d9d6] bg-white px-3 text-[12px] font-medium text-[#242424]">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Re-run processing
              </span>
              <span className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#d9d9d6] bg-white px-3 text-[12px] font-medium text-[#242424]">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Export
              </span>
              <span className="inline-flex h-8 items-center gap-2 rounded-[6px] bg-[#171717] px-3 text-[12px] font-medium text-white">
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                Share
              </span>
            </div>
          </header>

          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-6 py-4">
            <section className="rounded-[9px] border border-[#dededa] bg-[#f5f5f3] px-4 py-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#f2f2ef] text-[#3f3f3a]">
                  <Grid2X2 className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-3">
                    <h2 className="text-[14px] font-semibold text-[#171717]">Verification Agent</h2>
                    <span className="rounded-full bg-[#eeeeeb] px-3 py-1 font-mono text-[11px] text-[#7b7b76]">Loading</span>
                  </div>
                  <p className="mt-4 text-[13px] leading-[1.65] text-[#5f5f5b]">
                    Loading verified checklist findings and citations.
                  </p>
                </div>
                <ChevronDown className="mt-1 h-4 w-4 text-[#7b7b76]" aria-hidden="true" />
              </div>
            </section>

            <div className="mt-4 flex flex-wrap gap-2">
              {["All", "Found", "At risk", "Review", "Not found"].map((label, index) => (
                <span
                  key={label}
                  className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[12px] ${
                    index === 0 ? "border-[#171717] bg-[#ededeb] text-[#171717]" : "border-[#dededa] bg-white text-[#5f5f5b]"
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#8a8a86]" aria-hidden="true" />
                  {label}
                  <span className="text-[#8a8a86]">0</span>
                </span>
              ))}
            </div>

            <section className="mt-3 min-h-[635px] overflow-hidden rounded-[9px] border border-[#dededa] bg-white" aria-label="Loading checklist verification results">
              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  <col className="w-[42px]" />
                  <col className="w-[29%]" />
                  <col />
                  <col className="w-[118px]" />
                  <col className="w-[120px]" />
                </colgroup>
                <thead>
                  <tr className="h-9 border-b border-[#e0e0dc] text-left font-mono text-[11px] uppercase tracking-[0.08em] text-[#7b7b76]">
                    <th className="px-4 font-medium">#</th>
                    <th className="px-4 font-medium">Checklist item</th>
                    <th className="px-4 font-medium">Finding</th>
                    <th className="px-4 font-medium">Status</th>
                    <th className="px-4 font-medium">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {["01", "02", "03", "04", "05", "06"].map((index) => (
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
