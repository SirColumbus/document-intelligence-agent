type DocumentDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
};

export default async function DocumentDetailPage({ params }: DocumentDetailPageProps): Promise<JSX.Element> {
  const { id } = await params;

  return (
    <main className="grid min-h-screen bg-paper lg:grid-cols-[3fr_2fr]">
      <section className="border-r border-line px-6 py-8">
        <div className="mb-6 rounded-lg border border-line bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Document</p>
          <h1 className="mt-2 text-xl font-semibold text-ink">Processing document</h1>
          <p className="mt-1 text-sm text-slate-600">ID: {id}</p>
          <div className="mt-4 inline-flex rounded-full bg-warning/10 px-3 py-1 text-xs font-medium text-warning">
            PENDING
          </div>
        </div>

        <div className="grid gap-4">
          <section className="min-h-64 rounded-lg border border-line bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-ink">Raw text</h2>
            <p className="mt-3 text-sm text-slate-600">Raw OCR text appears here after processing starts.</p>
          </section>

          <section className="rounded-lg border border-line bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-ink">Extraction results</h2>
            <p className="mt-3 text-sm text-slate-600">Structured fields and confidence score appear here.</p>
          </section>

          <section className="rounded-lg border border-line bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-ink">Agent chat</h2>
            <p className="mt-3 text-sm text-slate-600">Grounded document questions unlock after extraction.</p>
          </section>
        </div>
      </section>

      <aside className="px-6 py-8">
        <section className="rounded-lg border border-line bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-ink">Artifact panel</h2>
          <p className="mt-3 text-sm text-slate-600">Generate versioned summaries, clauses, tables, reports, and risk flags.</p>
        </section>
      </aside>
    </main>
  );
}
