import { ChevronLeft, ChevronRight } from "lucide-react";

function SkeletonBlock({ className }: { className: string }): JSX.Element {
  return <div className={`animate-pulse rounded-lg bg-[#eeeeee] ${className}`} />;
}

export default function DocumentsLoading(): JSX.Element {
  return (
    <main className="min-h-screen bg-white text-[#171717]" aria-label="Loading documents">
      <section className="px-[55px] pb-10 pt-7 max-md:px-5">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h1 className="text-[25px] font-semibold leading-[1.15] tracking-[-0.015em] text-[#171717]">Documents</h1>
            <p className="mt-3 text-sm leading-none text-[#8a8a8a]">Upload and manage source documents.</p>
          </div>
          <div className="h-8 w-[118px] rounded-lg bg-[#111] opacity-60" />
        </div>

        <div className="mt-[26px] flex items-center gap-3">
          <SkeletonBlock className="h-9 w-[280px]" />
          <SkeletonBlock className="h-9 w-[96px]" />
          <SkeletonBlock className="h-9 w-[96px]" />
        </div>

        <section className="mt-[31px] overflow-hidden">
          <div className="min-w-[980px]">
            <div className="grid grid-cols-[40px_180px_minmax(0,1fr)_160px_170px_120px_150px_160px_64px] border-b border-[#efefef] px-3 py-3">
              {["select", "id", "name", "project", "type", "status", "created", "updated", "actions"].map((heading) => (
                <SkeletonBlock key={heading} className="h-4 w-20" />
              ))}
            </div>
            {["one", "two", "three", "four", "five", "six"].map((row) => (
              <div key={row} className="grid grid-cols-[40px_180px_minmax(0,1fr)_160px_170px_120px_150px_160px_64px] border-b border-[#f2f2f2] px-3 py-4">
                <SkeletonBlock className="h-4 w-4" />
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-56" />
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-28" />
                <SkeletonBlock className="h-5 w-20 rounded-full" />
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-8" />
              </div>
            ))}
          </div>
        </section>

        <div className="mt-[76px] flex gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#aaa]">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#eeeeee] bg-white text-[#aaa]">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </section>
    </main>
  );
}
