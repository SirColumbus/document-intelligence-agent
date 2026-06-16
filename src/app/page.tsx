import Link from "next/link";
import {
  ArrowRight,
  ClipboardCheck,
  FileSearch,
  FileText,
  LockKeyhole,
  Quote,
  ShieldCheck,
  Sparkles
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isSupabaseAuthConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

const workflowSteps = [
  "Private upload",
  "OCR pass",
  "AI extraction",
  "Versioned artifact review",
  "Grounded Q&A with citations"
] as const;

const capabilityCards = [
  {
    icon: LockKeyhole,
    label: "Private workflow",
    text: "Account-owned files stay private as they move through pending, processing, extracted, and failed states."
  },
  {
    icon: FileText,
    label: "Versioned artifacts",
    text: "Summaries, tables, risk reviews, and reports evolve without losing history."
  },
  {
    icon: ShieldCheck,
    label: "Confidence + audit trail",
    text: "Extractions include confidence signals, while key actions become traceable events."
  }
] as const;

const phaseCards = [
  {
    icon: ClipboardCheck,
    phase: "Phase 1",
    title: "Workflow",
    framing: "Prompt-based grounding proves the workflow works.",
    text: "Documents move through private storage, OCR, structured extraction, visible statuses, and reviewable artifact generation."
  },
  {
    icon: Quote,
    phase: "Phase 2",
    title: "Evidence",
    framing: "Retrieval-based grounding proves answers can point to evidence.",
    text: "Retrieval pulls the most relevant document sections before the AI answers, so outputs can cite the source material instead of relying only on a broad prompt."
  },
  {
    icon: FileSearch,
    phase: "Phase 3",
    title: "Evaluation",
    framing: "Measurement-based quality proves the system can improve.",
    text: "Evals measure document classification, field extraction accuracy, JSON validity, hallucination behavior, artifact format compliance, and citation support."
  }
] as const;

function DocumentIntelligenceVisual(): JSX.Element {
  return (
    <div
      className="dia-visual relative min-h-[360px] overflow-hidden border border-[#161616]/15 bg-[#f8f8f1] md:min-h-[500px]"
      aria-hidden="true"
    >
      <div className="absolute left-6 top-6 flex items-center gap-2 border border-[#161616]/15 bg-[#f8f8f1]/85 px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.24em] text-[#161616]/70">
        <span className="h-2 w-2 rounded-full bg-[#3DE9A0]" />
        Live extraction graph
      </div>

      <div className="dia-orbit absolute right-6 top-12 h-16 w-16 rounded-full border border-[#161616]/15 bg-[#f8f8f1]">
        <div className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#161616] bg-[#3DE9A0]" />
      </div>

      <div className="dia-document absolute bottom-[-36px] right-[-14px] w-[78%] max-w-[520px] rotate-[-7deg] border border-[#161616] bg-white shadow-[18px_18px_0_rgba(22,22,22,0.08)]">
        <div className="flex items-center justify-between border-b border-[#161616] px-5 py-4">
          <div>
            <div className="h-2 w-28 bg-[#161616]" />
            <div className="mt-2 h-2 w-16 bg-[#161616]/25" />
          </div>
          <div className="rounded-full border border-[#161616] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.18em]">
            Verified
          </div>
        </div>

        <div className="relative p-5">
          <div className="dia-scan-line absolute left-0 right-0 top-16 h-px bg-[#3DE9A0]" />
          <div className="space-y-3">
            <div className="h-3 w-[78%] bg-[#161616]" />
            <div className="h-3 w-[92%] bg-[#161616]/75" />
            <div className="h-3 w-[64%] bg-[#161616]/45" />
          </div>

          <div className="mt-7 grid grid-cols-[0.9fr_1.1fr] gap-3">
            <div className="dia-halftone min-h-36 border border-[#161616]/20 bg-[#f8f8f1]" />
            <div className="space-y-3">
              {["Counterparty", "Renewal risk", "Payment term", "Missing clause"].map((label, index) => (
                <div key={label} className="border border-[#161616]/20 bg-[#f8f8f1] p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#161616]/55">
                      0{index + 1}
                    </span>
                    <span className="h-2 w-12 bg-[#3DE9A0]" />
                  </div>
                  <div className="mt-3 h-2 w-full bg-[#161616]/70" />
                  <div className="mt-2 h-2 w-2/3 bg-[#161616]/25" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="dia-floating-note absolute left-6 top-[38%] w-44 border border-[#161616] bg-white p-4 shadow-[10px_10px_0_rgba(61,233,160,0.4)]">
        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#161616]/55">Answer source</p>
        <div className="mt-3 h-2 w-full bg-[#161616]" />
        <div className="mt-2 h-2 w-2/3 bg-[#161616]/35" />
      </div>
    </div>
  );
}

export default async function HomePage(): Promise<JSX.Element> {
  const supabaseConfigured = isSupabaseAuthConfigured();
  const user = supabaseConfigured ? await getCurrentUser() : null;

  return (
    <main className="dia-grid min-h-screen overflow-hidden bg-[#f8f8f1] text-[#161616]">
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-4 md:px-8">
        <header className="flex items-center justify-between gap-4 border-b border-[#161616]/15 pb-4">
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <BrandLogo />
            <div className="min-w-0">
              <p className="truncate text-xs font-bold uppercase tracking-[0.1em] sm:text-sm sm:tracking-[0.16em]">
                <span className="sm:hidden">Document AI</span>
                <span className="hidden sm:inline">Document Intelligence</span>
              </p>
              <p className="hidden truncate text-xs text-[#161616]/55 sm:block">Private document workflow</p>
            </div>
          </Link>

          <nav className="flex shrink-0 items-center gap-2">
            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex whitespace-nowrap items-center gap-2 rounded-full border border-[#161616] bg-[#161616] px-4 py-2 text-sm font-semibold text-[#f8f8f1] transition hover:bg-[#2a2a2a]"
              >
                Dashboard
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href={supabaseConfigured ? "/auth?mode=login" : "#setup"}
                  className="whitespace-nowrap rounded-full border border-[#161616]/20 bg-[#f8f8f1]/70 px-3.5 py-2 text-sm font-semibold text-[#161616] transition hover:border-[#161616] sm:px-4"
                >
                  Login
                </Link>
                <Link
                  href={supabaseConfigured ? "/auth?mode=signup" : "#setup"}
                  className="whitespace-nowrap rounded-full border border-[#161616] bg-[#161616] px-3.5 py-2 text-sm font-semibold text-[#f8f8f1] transition hover:bg-[#2a2a2a] sm:px-4"
                >
                  Sign Up
                </Link>
              </>
            )}
          </nav>
        </header>

        <section className="grid flex-1 items-center gap-8 py-8 lg:grid-cols-[minmax(0,1fr)_minmax(420px,0.88fr)] lg:py-10">
          <div className="relative z-10">
            <p className="w-fit max-w-full whitespace-nowrap bg-[#3DE9A0]/20 px-2 py-1.5 font-mono text-[8px] font-medium uppercase leading-6 tracking-[0.08em] text-[#35404a]/85 sm:text-[10px] sm:tracking-[0.1em] md:text-[11px] md:tracking-[0.12em]">
              AI document operations for legal, finance, and compliance teams
            </p>
            <h1 className="mt-5 max-w-4xl text-5xl font-black leading-[0.95] tracking-normal md:text-7xl">
              Turn private business documents into traceable AI work.
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-[#161616]/65 md:text-lg">
              Upload private business documents, extract structured data, generate versioned artifacts, and trace every
              answer, status change, and export back to the authenticated account that owns it.
            </p>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href={user ? "/dashboard" : supabaseConfigured ? "/auth?mode=signup" : "#setup"}
                className="inline-flex items-center gap-2 rounded-full border border-[#161616] bg-[#161616] px-5 py-3 text-sm font-semibold text-[#f8f8f1] transition hover:bg-[#2a2a2a]"
              >
                {user ? "Open dashboard" : "Sign Up"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href={user ? "/upload" : supabaseConfigured ? "/auth?mode=login" : "#setup"}
                className="inline-flex items-center gap-2 rounded-full border border-[#161616]/20 bg-[#f8f8f1]/70 px-5 py-3 text-sm font-semibold text-[#161616] transition hover:border-[#161616]"
              >
                {user ? "Upload document" : "Login"}
              </Link>
            </div>

            <div className="mt-9 grid border-y border-[#161616]/15 md:grid-cols-3">
              {capabilityCards.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className="border-b border-[#161616]/15 py-4 md:border-b-0 md:border-r md:px-5 first:md:pl-0 last:md:border-r-0"
                  >
                    <Icon className="h-5 w-5 text-[#161616]" aria-hidden="true" />
                    <h2 className="mt-3 text-sm font-bold">{item.label}</h2>
                    <p className="mt-2 text-sm leading-6 text-[#161616]/58">{item.text}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <aside className="space-y-4">
            <DocumentIntelligenceVisual />

            <div className="grid gap-4 md:grid-cols-[1fr_0.8fr]">
              <div className="border border-[#161616]/15 bg-[#f8f8f1]/80 p-4">
                <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#161616]/55">Workflow preview</p>
                <ol className="mt-4 grid gap-2">
                  {workflowSteps.map((step, index) => (
                    <li key={step} className="flex items-center gap-3 text-sm font-semibold">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#161616]/20 bg-white text-[11px]">
                        {index + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div id="setup" className="border border-[#161616]/15 bg-[#161616] p-4 text-[#f8f8f1]">
                <div className="flex items-center gap-3">
                  <Sparkles className="h-5 w-5 text-[#3DE9A0]" aria-hidden="true" />
                  <h2 className="text-sm font-bold">Access model</h2>
                </div>
                <p className="mt-3 text-sm leading-6 text-[#f8f8f1]/68">
                  API routes verify ownership before listing, reading, extracting, exporting, or deleting records.
                </p>
                {!supabaseConfigured ? (
                  <p className="mt-4 border border-[#3DE9A0]/35 bg-[#3DE9A0]/10 p-3 text-sm leading-6 text-[#f8f8f1]">
                    Add Supabase keys in <span className="font-mono text-xs">.env.local</span> to enable sign up and log in locally.
                  </p>
                ) : null}
              </div>
            </div>
          </aside>
        </section>

        <section className="border-t border-[#161616]/15 py-12 lg:py-16" aria-labelledby="phase-vision-title">
          <div className="grid gap-8 lg:grid-cols-[0.72fr_1.28fr] lg:items-start">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.28em] text-[#35404a]/75">System direction</p>
              <h2 id="phase-vision-title" className="mt-4 max-w-2xl text-3xl font-black leading-tight md:text-5xl">
                From workflow to evidence to evaluation.
              </h2>
              <p className="mt-5 max-w-xl text-base leading-7 text-[#161616]/64">
                The system starts as a production document workflow, then adds retrieval-backed citations, then measures
                AI quality with evals so outputs can be tested instead of merely trusted.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {phaseCards.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className="border border-[#161616]/15 bg-[#f8f8f1]/88 p-5">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#161616]/50">{item.phase}</p>
                      <Icon className="h-5 w-5 text-[#161616]" aria-hidden="true" />
                    </div>
                    <h3 className="mt-5 text-xl font-black">{item.title}</h3>
                    <p className="mt-3 text-sm font-semibold leading-6 text-[#161616]/78">{item.framing}</p>
                    <p className="mt-3 text-sm leading-6 text-[#161616]/60">{item.text}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="pb-14 lg:pb-20" aria-labelledby="org-value-title">
          <div className="grid gap-6 border-y border-[#161616]/15 py-7 lg:grid-cols-[0.55fr_1fr] lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.28em] text-[#35404a]/75">Operational value</p>
              <h2 id="org-value-title" className="mt-3 text-2xl font-black leading-tight md:text-3xl">
                Why this matters in organizations
              </h2>
            </div>
            <p className="max-w-3xl text-base leading-7 text-[#161616]/66">
              Legal, finance, procurement, and compliance teams do not only need faster summaries. They need structured
              data, evidence-backed answers, reviewable outputs, clear failure states, and a way to measure whether the AI
              system is reliable.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
