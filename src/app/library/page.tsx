import Link from "next/link";

const emptyDocuments: never[] = [];

export default function LibraryPage(): JSX.Element {
  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-6 py-10">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Library</h1>
          <p className="mt-1 text-sm text-slate-600">Your processed documents will appear here.</p>
        </div>
        <Link href="/upload" className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white">
          Upload
        </Link>
      </div>

      {emptyDocuments.length === 0 ? (
        <section className="rounded-lg border border-line bg-white p-10 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-ink">No documents yet</h2>
          <p className="mt-2 text-sm text-slate-600">Upload a document to start the extraction pipeline.</p>
        </section>
      ) : null}
    </main>
  );
}
