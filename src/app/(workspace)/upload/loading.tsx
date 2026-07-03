function SkeletonBlock({ className }: { className: string }): JSX.Element {
  return <div className={`animate-pulse rounded-lg bg-stone-200/80 ${className}`} />;
}

export default function UploadLoading(): JSX.Element {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-4xl flex-col px-4 py-8 text-stone-950 md:px-8">
      <div className="mb-8 border-b border-stone-200 pb-6">
        <SkeletonBlock className="h-4 w-28" />
        <SkeletonBlock className="mt-3 h-8 w-full max-w-[360px]" />
        <SkeletonBlock className="mt-3 h-5 w-full max-w-[640px]" />
      </div>

      <div className="flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center shadow-sm">
        <SkeletonBlock className="h-14 w-14 rounded-xl" />
        <SkeletonBlock className="mt-5 h-6 w-44" />
        <SkeletonBlock className="mt-3 h-4 w-full max-w-md" />
        <SkeletonBlock className="mt-2 h-4 w-full max-w-sm" />
        <SkeletonBlock className="mt-6 h-8 w-40 rounded-full" />
      </div>
    </main>
  );
}
