import Link from "next/link";
import { FileUp, Library } from "lucide-react";

export default function HomePage(): JSX.Element {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-10">
      <header className="mb-10 flex items-center justify-between border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Document Intelligence Agent</h1>
          <p className="mt-1 text-sm text-slate-600">Process, extract, reason, version, and export business documents.</p>
        </div>
      </header>

      <section className="grid flex-1 content-center gap-4 md:grid-cols-2">
        <Link
          href="/upload"
          className="rounded-lg border border-line bg-white p-6 shadow-sm transition hover:border-accent"
        >
          <FileUp className="mb-4 h-7 w-7 text-accent" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-ink">Upload a document</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Start a private OCR and extraction workflow.</p>
        </Link>

        <Link
          href="/library"
          className="rounded-lg border border-line bg-white p-6 shadow-sm transition hover:border-accent"
        >
          <Library className="mb-4 h-7 w-7 text-accent" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-ink">Open library</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Review documents, statuses, extractions, and artifacts.</p>
        </Link>
      </section>
    </main>
  );
}
