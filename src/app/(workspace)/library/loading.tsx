function SkeletonBlock({ className }: { className: string }): JSX.Element {
  return <div className={`animate-pulse rounded-lg bg-stone-200/80 ${className}`} />;
}

export default function LibraryLoading(): JSX.Element {
  return (
    <main className="min-h-screen bg-white text-[#171717]">
      <section className="px-[55px] pb-10 pt-7 max-md:px-5">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0 flex-1">
            <SkeletonBlock className="h-7 w-32" />
            <SkeletonBlock className="mt-3 h-4 w-full max-w-[340px]" />
          </div>
          <SkeletonBlock className="h-8 w-32" />
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <SkeletonBlock className="h-8 w-full sm:w-80" />
          <SkeletonBlock className="h-8 w-full sm:w-[150px]" />
          <SkeletonBlock className="h-8 w-full sm:w-[132px]" />
        </div>

        <section className="mt-[31px] overflow-hidden">
          <div className="min-w-[980px]">
            <div className="grid grid-cols-[40px_180px_minmax(0,1fr)_170px_120px_150px_160px] border-b border-[#efefef] px-3 py-3">
              {["select", "id", "name", "type", "status", "created", "updated"].map((heading) => (
                <SkeletonBlock key={heading} className="h-4 w-20" />
              ))}
            </div>
            {["one", "two", "three", "four", "five", "six"].map((row) => (
              <div key={row} className="grid grid-cols-[40px_180px_minmax(0,1fr)_170px_120px_150px_160px] border-b border-[#f2f2f2] px-3 py-4">
                <SkeletonBlock className="h-4 w-4" />
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-56" />
                <SkeletonBlock className="h-4 w-28" />
                <SkeletonBlock className="h-5 w-20 rounded-full" />
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-24" />
              </div>
            ))}
          </div>
        </section>
      </section>
    </main>
  );
}
