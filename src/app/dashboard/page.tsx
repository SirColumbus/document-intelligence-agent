import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  DatabaseZap,
  FileSearch,
  FileText,
  FolderOpen,
  ShieldCheck,
  UploadCloud
} from "lucide-react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { SupabaseSetupPanel } from "@/components/supabase-setup-panel";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isDatabaseConfigured, isSupabaseAuthConfigured } from "@/lib/env";
import { listDocumentsForUser, toDocumentSummary } from "@/lib/services/document-service";
import type { DocumentSummary } from "@/types/api";

export const dynamic = "force-dynamic";

type PipelineMetric = {
  label: string;
  value: number;
  detail: string;
  tone: "neutral" | "amber" | "blue" | "green" | "red";
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(new Date(value));
}

function statusClassName(status: DocumentSummary["status"]): string {
  if (status === "EXTRACTED") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (status === "FAILED") {
    return "border-red-200 bg-red-50 text-red-700";
  }

  if (status === "PROCESSING") {
    return "border-sky-200 bg-sky-50 text-sky-700";
  }

  return "border-amber-200 bg-amber-50 text-amber-700";
}

function statusDotClassName(status: DocumentSummary["status"]): string {
  if (status === "EXTRACTED") {
    return "bg-emerald-500";
  }

  if (status === "FAILED") {
    return "bg-red-500";
  }

  if (status === "PROCESSING") {
    return "bg-sky-500";
  }

  return "bg-amber-500";
}

function metricToneClassName(tone: PipelineMetric["tone"]): string {
  if (tone === "amber") {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }

  if (tone === "blue") {
    return "border-sky-200 bg-sky-50 text-sky-700";
  }

  if (tone === "green") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (tone === "red") {
    return "border-red-200 bg-red-50 text-red-700";
  }

  return "border-stone-200 bg-white text-stone-700";
}

function statusMessage(status: DocumentSummary["status"]): string {
  if (status === "FAILED") {
    return "Needs review";
  }

  if (status === "PROCESSING") {
    return "OCR and extraction running";
  }

  if (status === "EXTRACTED") {
    return "Ready for artifacts";
  }

  return "Queued for processing";
}

function typeLabel(type: DocumentSummary["documentType"]): string {
  return type.replaceAll("_", " ");
}

export default async function HomePage(): Promise<JSX.Element> {
  if (!isSupabaseAuthConfigured()) {
    return (
      <AppShell active="home" title="Operations dashboard" subtitle="Authentication setup required">
        <SupabaseSetupPanel />
      </AppShell>
    );
  }

  if (!isDatabaseConfigured()) {
    return (
      <AppShell active="home" title="Operations dashboard" subtitle="Database setup required">
        <SupabaseSetupPanel variant="database" />
      </AppShell>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  const documents = (await listDocumentsForUser(user.id)).map(toDocumentSummary);
  const totalDocuments = documents.length;
  const pendingDocuments = documents.filter((document) => document.status === "PENDING").length;
  const processingDocuments = documents.filter((document) => document.status === "PROCESSING").length;
  const extractedDocuments = documents.filter((document) => document.status === "EXTRACTED").length;
  const failedDocuments = documents.filter((document) => document.status === "FAILED");
  const activeQueue = documents.filter((document) => document.status !== "EXTRACTED").slice(0, 6);
  const recentDocuments = (activeQueue.length > 0 ? activeQueue : documents).slice(0, 6);

  const metrics: PipelineMetric[] = [
    {
      label: "Total records",
      value: totalDocuments,
      detail: "Controlled documents",
      tone: "neutral"
    },
    {
      label: "Queued",
      value: pendingDocuments,
      detail: "Waiting for processing",
      tone: "amber"
    },
    {
      label: "Processing",
      value: processingDocuments,
      detail: "OCR or extraction active",
      tone: "blue"
    },
    {
      label: "Extracted",
      value: extractedDocuments,
      detail: "Ready for outputs",
      tone: "green"
    },
    {
      label: "Attention",
      value: failedDocuments.length,
      detail: failedDocuments.length > 0 ? "Retry or inspect" : "No failed runs",
      tone: failedDocuments.length > 0 ? "red" : "neutral"
    }
  ];

  const pipelineStates = [
    { label: "Queued", count: pendingDocuments, status: "PENDING" as const },
    { label: "Processing", count: processingDocuments, status: "PROCESSING" as const },
    { label: "Extracted", count: extractedDocuments, status: "EXTRACTED" as const },
    { label: "Failed", count: failedDocuments.length, status: "FAILED" as const }
  ];

  return (
    <AppShell active="home" title="Operations dashboard" subtitle="Private intake, extraction, and artifact visibility">
      <main className="min-h-[calc(100vh-3.5rem)] bg-[#f6f5f2] text-[#1f1f1d]">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
          <section className="flex flex-col gap-5 border-b border-stone-200 pb-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">Document operations</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-[-0.02em] text-stone-950 md:text-4xl">
                Operations dashboard
              </h2>
              <p className="mt-3 text-sm leading-6 text-stone-600 md:text-base">
                Monitor private intake, OCR, extraction, artifact readiness, and failed runs from one focused workspace.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/library"
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-stone-300 bg-white px-3.5 text-sm font-medium text-stone-800 shadow-sm transition hover:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-stone-400"
              >
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                Library
              </Link>
              <Link
                href="/upload"
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-stone-950 px-3.5 text-sm font-medium text-white shadow-sm transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-400"
              >
                <UploadCloud className="h-4 w-4" aria-hidden="true" />
                Upload document
              </Link>
            </div>
          </section>

          <section className="mt-6 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
            <div className="grid divide-y divide-stone-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-5">
              {metrics.map((metric) => (
                <div key={metric.label} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium text-stone-600">{metric.label}</p>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${metricToneClassName(metric.tone)}`}>
                      {metric.value}
                    </span>
                  </div>
                  <p className="mt-5 text-3xl font-semibold tracking-[-0.03em] text-stone-950">{metric.value}</p>
                  <p className="mt-1 text-sm text-stone-500">{metric.detail}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
              <div className="flex flex-col gap-3 border-b border-stone-200 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-5">
                <div>
                  <h3 className="text-base font-semibold text-stone-950">Work queue</h3>
                  <p className="mt-1 text-sm text-stone-500">Prioritized documents that need processing, review, or artifact follow-up.</p>
                </div>
                <Link
                  href="/library"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-700 transition hover:text-stone-950"
                >
                  View full library
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>

              {recentDocuments.length > 0 ? (
                <div>
                  <div className="hidden grid-cols-[minmax(0,1.25fr)_150px_140px_120px] border-b border-stone-200 bg-stone-50 px-5 py-3 text-xs font-semibold uppercase tracking-[0.06em] text-stone-500 md:grid">
                    <span>Document</span>
                    <span>Type</span>
                    <span>Status</span>
                    <span>Uploaded</span>
                  </div>
                  <div className="divide-y divide-stone-200">
                    {recentDocuments.map((document) => (
                      <Link
                        key={document.id}
                        href={`/documents/${document.id}`}
                        className="grid gap-3 px-4 py-4 transition hover:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-stone-400 md:grid-cols-[minmax(0,1.25fr)_150px_140px_120px] md:items-center md:px-5"
                      >
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusDotClassName(document.status)}`} />
                            <p className="truncate text-sm font-medium text-stone-950">{document.fileName}</p>
                          </div>
                          <p className="mt-1 text-sm text-stone-500">{statusMessage(document.status)}</p>
                          {document.failureReason ? (
                            <p className="mt-1 line-clamp-2 text-xs text-red-700">{document.failureReason}</p>
                          ) : null}
                        </div>
                        <div className="text-sm text-stone-600">
                          <span className="md:hidden">Type: </span>
                          {typeLabel(document.documentType)}
                        </div>
                        <div>
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${statusClassName(document.status)}`}
                          >
                            {document.status}
                          </span>
                        </div>
                        <div className="text-sm text-stone-500">
                          <p>{formatDate(document.uploadDate)}</p>
                          <p className="mt-1 text-xs text-stone-400">{document.artifactCount} artifacts</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="px-4 py-14 md:px-5">
                  <div className="mx-auto flex max-w-xl flex-col items-center text-center">
                    <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-stone-200 bg-stone-50">
                      <UploadCloud className="h-5 w-5 text-stone-700" aria-hidden="true" />
                    </span>
                    <h4 className="mt-4 text-lg font-semibold text-stone-950">No documents in the queue</h4>
                    <p className="mt-2 text-sm leading-6 text-stone-500">
                      Upload the first document to start intake, validation, OCR, extraction, and artifact tracking.
                    </p>
                    <Link
                      href="/upload"
                      className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-stone-950 px-3.5 text-sm font-medium text-white transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-400"
                    >
                      Start intake
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <aside className="space-y-4">
              <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">Priority now</p>
                    <h3 className="mt-2 text-base font-semibold text-stone-950">Pipeline health</h3>
                  </div>
                  <Clock3 className="h-5 w-5 text-stone-500" aria-hidden="true" />
                </div>

                <div className="mt-4 space-y-2">
                  {pipelineStates.map((item) => (
                    <div key={item.label} className="flex items-center justify-between rounded-lg border border-stone-200 px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className={`h-2.5 w-2.5 rounded-full ${statusDotClassName(item.status)}`} />
                        <span className="text-sm font-medium text-stone-700">{item.label}</span>
                      </div>
                      <span className="text-sm font-semibold text-stone-950">{item.count}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-stone-950">Attention queue</h3>
                </div>

                {failedDocuments.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    {failedDocuments.slice(0, 3).map((document) => (
                      <Link
                        key={document.id}
                        href={`/documents/${document.id}`}
                        className="block rounded-lg border border-red-200 bg-red-50 p-3 transition hover:border-red-300 focus:outline-none focus:ring-2 focus:ring-red-300"
                      >
                        <p className="truncate text-sm font-medium text-red-950">{document.fileName}</p>
                        <p className="mt-1 text-xs font-semibold uppercase tracking-[0.06em] text-red-700">
                          {typeLabel(document.documentType)}
                        </p>
                        <p className="mt-2 line-clamp-2 text-sm text-red-700">{document.failureReason ?? "Extraction requires review."}</p>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm leading-6 text-stone-600">
                    No failed runs. New failures will appear here for quick retry or inspection.
                  </p>
                )}
              </section>

              <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-stone-600" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-stone-950">Control model</h3>
                </div>
                <div className="mt-4 space-y-3">
                  {[
                    { icon: FileText, label: "Private intake", detail: "Auth and ownership are checked before document operations." },
                    { icon: FileSearch, label: "Grounded extraction", detail: "Structured outputs are stateful and reviewable." },
                    { icon: DatabaseZap, label: "Versioned artifacts", detail: "Generated work is tracked instead of overwritten." },
                    { icon: CheckCircle2, label: "Audit-ready flow", detail: "Status changes remain visible to operators." }
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <div key={item.label} className="flex gap-3">
                        <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-100">
                          <Icon className="h-4 w-4 text-stone-600" aria-hidden="true" />
                        </span>
                        <div>
                          <p className="text-sm font-medium text-stone-950">{item.label}</p>
                          <p className="mt-0.5 text-sm leading-5 text-stone-500">{item.detail}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </aside>
          </section>
        </div>
      </main>
    </AppShell>
  );
}
