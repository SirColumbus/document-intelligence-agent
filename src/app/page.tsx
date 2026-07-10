import Link from "next/link";
import {
  ChartNoAxesCombined,
  FileSearch,
  GitBranch,
  ListChecks,
  SearchCheck,
  SquareStack,
  Table2,
  Workflow
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { HomeAuthActions } from "@/components/home-auth-actions";
import { LandingScrollButton } from "@/components/landing-scroll-button";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { getOptionalSupabasePublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

const matrixPreviewRows = [
  {
    document: "Credit agreement",
    finding: "Covenant breach notice",
    status: "At risk",
    evidence: "3 citations"
  },
  {
    document: "Vendor MSA",
    finding: "Auto-renewal clause",
    status: "Needs review",
    evidence: "2 citations"
  },
  {
    document: "Invoice package",
    finding: "Payment exception",
    status: "Found",
    evidence: "4 citations"
  }
] as const;

const heroProjectDocuments = [
  {
    name: "Credit Agreement - Project E",
    type: "Finance credit file",
    updated: "Updated 5 hours ago",
    checks: "6/6 checks complete"
  },
  {
    name: "Investor Rights Agreement",
    type: "Legal agreement",
    updated: "Updated 5 hours ago",
    checks: "6/6 checks complete"
  },
  {
    name: "Vendor MSA - Security Addendum",
    type: "Legal contract",
    updated: "Updated 4 hours ago",
    checks: "6/6 checks complete"
  },
  {
    name: "Invoice Package - Q4",
    type: "Finance invoice",
    updated: "Updated 4 hours ago",
    checks: "6/6 checks complete"
  },
  {
    name: "Board Consent Packet",
    type: "Legal board consent",
    updated: "Updated 3 hours ago",
    checks: "6/6 checks complete"
  }
] as const;

const heroMatrixRows = [
  {
    document: "Credit Agreement - Project E",
    type: "Finance credit file",
    governingLaw: "New York law applies",
    changeControl: "Majority owner consent",
    restrictions: "Assignment consent required",
    cap: "1.0x fees paid"
  },
  {
    document: "Investor Rights Agreement",
    type: "Legal agreement",
    governingLaw: "Delaware law applies",
    changeControl: "No explicit control trigger",
    restrictions: "Affiliate transfer allowed",
    cap: "Not specified"
  },
  {
    document: "Vendor MSA - Security Addendum",
    type: "Legal contract",
    governingLaw: "California law applies",
    changeControl: "Notice required",
    restrictions: "Consent required",
    cap: "12 months fees"
  },
  {
    document: "Invoice Package - Q4",
    type: "Finance invoice",
    governingLaw: "Not found in source",
    changeControl: "No review trigger",
    restrictions: "No assignment clause",
    cap: "Not applicable"
  },
  {
    document: "Board Consent Packet",
    type: "Legal board consent",
    governingLaw: "Nevada law referenced",
    changeControl: "Investor approval required",
    restrictions: "Board consent required",
    cap: "Not specified"
  }
] as const;

const documentTypeRail = [
  {
    title: "Contracts",
    text: "Extract clauses, obligations, renewals, and missing terms with citations."
  },
  {
    title: "Credit files",
    text: "Review borrower packages, covenants, exceptions, and source evidence."
  },
  {
    title: "Invoices",
    text: "Find payment exceptions, mismatches, approvals, and supporting context."
  },
  {
    title: "Financial statements",
    text: "Turn statements and schedules into structured review-ready findings."
  },
  {
    title: "Board packs",
    text: "Summarize decisions, risks, financial updates, and action items."
  },
  {
    title: "Scanned PDFs",
    text: "Run OCR, extraction, typing, and evidence indexing over image-heavy files."
  },
  {
    title: "Vendor files",
    text: "Analyze MSAs, security docs, diligence files, and vendor-risk packets."
  },
  {
    title: "Risk memos",
    text: "Compare risk statements, mitigants, open issues, and approval notes."
  }
] as const;

const howItWorksCards = [
  {
    step: "STEP 01",
    title: "Indexes private documents",
    text: "Extracts text, metadata, pages, chunks, and embeddings from owner-scoped source files.",
    variant: "index"
  },
  {
    step: "STEP 02",
    title: "Runs retrieval and checklist agents",
    text: "Retrieves relevant evidence before answering workflow questions and assigning risk state.",
    variant: "agents"
  },
  {
    step: "STEP 03",
    title: "Stores reviewable findings",
    text: "Persists citations, confidence, reviewer status, matrix cells, artifacts, and quality signals.",
    variant: "review"
  }
] as const;

const adaptationPanels = [
  {
    icon: ListChecks,
    eyebrow: "Checklist templates",
    title: "Turn expert review playbooks into reusable workflows.",
    text: "Run repeatable question sets for contract review, credit review, invoice audit, board-pack summary, or vendor-risk work.",
    bullets: ["Questions stay consistent", "Risk guidance is preserved", "Runs are tracked over time"]
  },
  {
    icon: ChartNoAxesCombined,
    eyebrow: "Quality scoring",
    title: "Measure whether the AI work is reliable enough to use.",
    text: "Evals check classification, structured extraction, JSON validity, hallucination behavior, citation support, and workflow performance.",
    bullets: ["Citation support rate", "Average confidence", "Evidence gap count"]
  }
] as const;

const faqItems = [
  {
    question: "Is this just chat with a PDF?",
    answer:
      "No. The product runs owner-scoped document workflows: extraction, retrieval, checklist analysis, cited findings, matrix comparison, review, artifacts, and evals."
  },
  {
    question: "What makes the outputs reviewable?",
    answer:
      "Findings carry status, risk level, rationale, confidence, citations, reviewer decision, reviewer note, trace events, and quality signals."
  },
  {
    question: "How does it handle multiple documents?",
    answer:
      "Projects group source files, run a checklist across the set, and persist a document-by-question matrix with evidence and trace for each cell."
  }
] as const;

const organizationNodes = ["LEGAL", "FINANCE", "RISK", "COMPLIANCE", "PROCUREMENT", "OPERATIONS"] as const;

const landingNavItems = [
  { targetId: "how-it-works", label: "Overview", icon: Workflow },
  { targetId: "adaptive-title", label: "Matrix", icon: Table2 },
  { targetId: "org-value-title", label: "Value", icon: FileSearch }
] as const;

function HowItWorksGraphic({ variant }: { variant: (typeof howItWorksCards)[number]["variant"] }): JSX.Element {
  if (variant === "index") {
    return (
      <div className="dia-agent-frame">
        <div className="dia-agent-grid relative h-64 overflow-hidden bg-[#2d2d3f]">
          <div className="absolute left-1/2 top-1/2 h-28 w-28 -translate-x-1/2 -translate-y-1/2 border border-[#c8f9b8] bg-[#5d82ff]" />
          <div className="absolute left-[18%] top-[28%] h-4 w-4 bg-[#ffb8f5]" />
          <div className="absolute left-[31%] top-[60%] h-4 w-4 bg-[#d7ffab]" />
          <div className="absolute right-[26%] top-[34%] h-4 w-4 bg-[#ffb8f5]" />
          <div className="absolute right-[35%] bottom-[20%] h-4 w-4 bg-[#d7ffab]" />
          <div className="absolute left-8 right-8 top-1/2 h-px bg-[#d7ffab]/45" />
          <div className="absolute bottom-8 left-8 right-8 h-px bg-[#d7ffab]/35" />
          <div className="absolute left-1/2 top-8 bottom-8 w-px bg-[#d7ffab]/35" />
        </div>
      </div>
    );
  }

  if (variant === "agents") {
    return (
      <div className="dia-agent-frame">
        <div className="relative h-64 overflow-hidden bg-[#2d2d3f]">
          <div className="absolute left-1/2 top-8 h-20 w-40 -translate-x-1/2 border border-[#1ee3b1]/50 bg-[linear-gradient(90deg,rgba(30,227,177,0.24)_1px,transparent_1px),linear-gradient(rgba(30,227,177,0.24)_1px,transparent_1px)] bg-[length:20px_16px] [transform:perspective(260px)_rotateX(58deg)] sm:w-48 sm:[transform:perspective(280px)_rotateX(58deg)]" />
          <div className="absolute bottom-8 left-1/2 h-20 w-40 -translate-x-1/2 border border-[#1ee3b1]/50 bg-[linear-gradient(90deg,rgba(30,227,177,0.24)_1px,transparent_1px),linear-gradient(rgba(30,227,177,0.24)_1px,transparent_1px)] bg-[length:20px_16px] [transform:perspective(260px)_rotateX(-58deg)] sm:w-48 sm:[transform:perspective(280px)_rotateX(-58deg)]" />
          <div className="absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 border border-[#c8f9b8] bg-[#5d82ff]" />
          <div className="absolute left-8 top-1/2 -translate-y-1/2 border border-[#b7ffd0] bg-[#b7ffd0] px-3 py-2 text-[11px] font-bold uppercase text-[#244033]">
            Evidence agent
          </div>
          <div className="absolute right-8 top-1/2 -translate-y-1/2 border border-[#ffb8f5] bg-[#ffb8f5] px-3 py-2 text-[11px] font-bold uppercase text-[#3d2640]">
            Checklist
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dia-agent-frame">
      <div className="relative h-64 overflow-hidden bg-[#2d2d3f]">
        <div className="absolute inset-x-8 top-10 border border-[#526cff]/50 p-4">
          <div className="h-3 w-32 bg-[#f8f8f1]" />
          <div className="mt-3 h-3 w-48 bg-[#f8f8f1]/55" />
        </div>
        <div className="absolute left-10 right-10 top-[42%] border border-[#3DE9A0]/40 bg-[#b7ffd0] p-4 text-[#123527]">
          <p className="text-xs font-black">Reviewer decision</p>
          <p className="mt-1 text-sm">Approve with citation support</p>
        </div>
        <div className="absolute bottom-10 left-20 right-6 border border-[#ffb8f5]/45 bg-[#ffb8f5] p-3 text-[#35213a]">
          <p className="text-xs font-black">Quality signal</p>
          <p className="mt-1 text-sm">Evidence gap count: 0</p>
        </div>
      </div>
    </div>
  );
}

function DocumentIntelligenceVisual(): JSX.Element {
  return (
    <div
      className="dia-hero-product-stage relative hidden min-h-[560px] w-[calc(100%-2.5rem)] overflow-hidden border border-[#2b2b2b] bg-[#070707] text-[#f7f7f3] lg:ml-10 lg:block xl:ml-14 xl:w-[calc(100%-3.5rem)]"
      aria-label="Document Intelligence project overview preview"
    >
      <div className="dia-hero-product-rail pointer-events-none absolute inset-y-0 left-0 z-20 w-[136px] border-r border-white/10 bg-[#101010]/95 px-7 pt-8">
        <div className="space-y-3 text-[13px] font-semibold leading-none" aria-hidden="true">
          <p className="dia-hero-rail-link dia-hero-rail-overview">
            Project Overview
          </p>
          <p className="dia-hero-rail-link dia-hero-rail-matrix">
            Matrix
          </p>
          <p className="text-white/44">
            Automated workflows
          </p>
          <p className="text-white/44">
            Financial context
          </p>
        </div>
      </div>

      <div className="dia-hero-product-backdrop absolute inset-y-0 left-[136px] right-0" />
      <div className="dia-hero-product-vline dia-hero-product-vline-left" />
      <div className="dia-hero-product-vline dia-hero-product-vline-right" />

      <div className="dia-hero-product-window absolute left-[172px] right-[34px] top-1/2 z-10 border border-white/14 bg-[#090909]/88 shadow-[0_34px_100px_rgba(0,0,0,0.62)] backdrop-blur-sm">
        <div className="flex h-14 items-center justify-between gap-4 border-b border-white/10 px-5">
          <div className="relative h-5 min-w-[190px] overflow-hidden text-sm font-medium text-white">
            <p className="dia-hero-title-overview absolute inset-0 truncate">Project Overview</p>
            <p className="dia-hero-title-matrix absolute inset-0 truncate">Project Matrix Review</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-lg leading-none text-white/72 xl:inline">...</span>
            {["Invite", "Automate", "Export"].map((label) => (
              <span key={label} className="hidden border border-white/10 bg-white/10 px-3 py-2 text-[10px] font-bold text-white/90 xl:inline-flex">
                {label}
              </span>
            ))}
            <span className="bg-[#4b4cff] px-3 py-2 text-[10px] font-bold text-white">Share</span>
          </div>
        </div>

        <div className="relative h-[378px] overflow-hidden bg-[#111] xl:h-[420px]">
          <div className="dia-hero-view-track absolute inset-0 flex">
          <div className="dia-hero-view dia-hero-view-overview min-w-0 shrink-0 p-4 text-white">
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
              <div className="min-w-0">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-3 text-[11px] font-semibold text-white/56">
                      <span className="text-white">Home</span>
                      <span>Matrix</span>
                    </div>
                    <h3 className="mt-3 text-xl font-semibold tracking-normal text-white">Project E</h3>
                    <p className="mt-2 max-w-[360px] text-xs leading-5 text-white/56">
                      Keep source documents and checklist work organized for review.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center rounded-full border border-white/10 bg-black/25 px-1.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                    {[
                      { label: "CT", color: "#d96b3d" },
                      { label: "D", color: "#7c6ca4" },
                      { label: "P", color: "#0c0c0f" }
                    ].map((reviewer, index) => (
                      <span
                        key={reviewer.label}
                        className={index === 0 ? "flex h-6 w-6 items-center justify-center rounded-full border border-white/20 text-[8px] font-bold text-white shadow-[0_2px_8px_rgba(0,0,0,0.35)]" : "-ml-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white/20 text-[8px] font-bold text-white shadow-[0_2px_8px_rgba(0,0,0,0.35)]"}
                        style={{ backgroundColor: reviewer.color }}
                      >
                        {reviewer.label}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-6 divide-y divide-white/[0.08] border-y border-white/[0.09]">
                  {heroProjectDocuments.map((document) => (
                    <div key={document.name} className="grid grid-cols-[1fr_112px] items-center gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-white">{document.name}</p>
                        <p className="mt-1 text-[11px] text-white/42">{document.updated}</p>
                      </div>
                      <span className="justify-self-end truncate rounded-full border border-[#7ea1ff]/20 bg-[#7ea1ff]/10 px-2.5 py-1.5 text-[9px] font-semibold text-[#a9bdff]">
                        {document.type}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="min-w-0 rounded-[6px] border border-white/10 bg-white/[0.032] p-3">
                <div className="grid grid-cols-3 gap-1 rounded-[5px] bg-white/[0.055] p-1 text-center text-[10px] text-white/50">
                  <span className="rounded-[4px] bg-white/12 py-1.5 text-white">Checklist</span>
                  <span className="py-1.5">History</span>
                  <span className="py-1.5">Sources</span>
                </div>

                <div className="mt-4 flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-white">Project checklist</h4>
                    <p className="mt-1 text-[11px] leading-4 text-white/50">Cited review across project files.</p>
                  </div>
                  <span className="shrink-0 rounded-full border border-[#3de9a0]/30 bg-[#3de9a0]/10 px-2.5 py-1 text-[9px] font-semibold text-[#76f0bc]">
                    Complete
                  </span>
                </div>

                <div className="mt-4 rounded-[5px] bg-white px-3 py-2 text-center text-[11px] font-bold text-[#111]">
                  Run checklist again
                </div>

                <div className="mt-3 rounded-[6px] border border-white/[0.08] bg-[#171717]/95 p-3">
                  <div className="flex items-center justify-between text-[11px] text-white/82">
                    <span>Completed 5/5 documents</span>
                    <span>100%</span>
                  </div>
                  <div className="mt-2.5 h-1.5 rounded-full bg-white/10">
                    <span className="block h-full w-full rounded-full bg-[#3de9a0]" />
                  </div>
                  <p className="mt-2.5 text-[11px] leading-4 text-white/48">12 cited findings, 18 evidence gaps.</p>

                  <div className="mt-3 space-y-1.5">
                    {heroProjectDocuments.slice(0, 4).map((document) => (
                      <div key={`check-${document.name}`} className="flex items-center justify-between gap-3 rounded-[4px] border border-white/[0.07] bg-white/[0.032] px-2.5 py-1.5">
                        <span className="truncate text-[11px] text-white/78">{document.name}</span>
                        <span className="shrink-0 text-[9px] text-white/44">{document.checks}</span>
                      </div>
                    ))}
                    <div className="rounded-[4px] border border-dashed border-white/[0.08] px-2.5 py-1.5 text-center text-[10px] text-white/36">
                      1 more source complete
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="dia-hero-view dia-hero-view-matrix min-w-0 shrink-0 p-4 text-white">
            <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3">
              <div>
                <p className="text-[11px] font-semibold text-[#7ea1ff]">Matrix</p>
                <h3 className="mt-1 text-lg font-semibold text-white">Project E</h3>
              </div>
              <span className="rounded-full border border-[#3de9a0]/30 bg-[#3de9a0]/10 px-3 py-1.5 text-[10px] font-semibold text-[#76f0bc]">
                30 cells generated
              </span>
            </div>

            <div className="mt-3 overflow-hidden rounded-[5px] border border-white/10">
              <div className="grid grid-cols-[34px_170px_104px_minmax(112px,1fr)_minmax(112px,1fr)_minmax(112px,1fr)] border-b border-white/10 bg-white/[0.04] text-[10px] font-semibold text-white/52">
                <span className="px-3 py-3 font-mono">#</span>
                <span className="px-3 py-3">Document</span>
                <span className="px-3 py-3">Type</span>
                <span className="px-3 py-3">Governing law</span>
                <span className="px-3 py-3">Change control</span>
                <span className="px-3 py-3">Assignment</span>
              </div>
              {heroMatrixRows.map((row, index) => (
                <div key={row.document} className="grid min-h-[47px] grid-cols-[34px_170px_104px_minmax(112px,1fr)_minmax(112px,1fr)_minmax(112px,1fr)] items-center border-b border-white/[0.07] bg-[#171717]/95 text-[11px] last:border-b-0">
                  <span className="px-3 font-mono text-white/52">{index + 1}</span>
                  <span className="mx-3 truncate rounded-[3px] border border-white/12 bg-white/[0.04] px-2.5 py-2 text-white">
                    {row.document}
                  </span>
                  <span className="mx-2 truncate rounded-full border border-[#7ea1ff]/20 bg-[#7ea1ff]/10 px-2.5 py-1.5 text-[9px] font-semibold text-[#a9bdff]">
                    {row.type}
                  </span>
                  <span className="truncate px-3 text-white/76">
                    <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#25d65d]" />
                    {row.governingLaw}
                  </span>
                  <span className="truncate px-3 text-white/72">
                    <span className="mr-2 inline-block h-0 w-0 border-y-[5px] border-l-[8px] border-y-transparent border-l-[#ff3030]" />
                    {row.changeControl}
                  </span>
                  <span className="truncate px-3 text-white/72">
                    <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[#25d65d]" />
                    {row.restrictions}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-[10px] text-white/52">
              <span className="rounded-[4px] border border-white/[0.08] bg-white/[0.035] px-3 py-2">12 cited findings</span>
              <span className="rounded-[4px] border border-white/[0.08] bg-white/[0.035] px-3 py-2">18 evidence gaps</span>
              <span className="rounded-[4px] border border-white/[0.08] bg-white/[0.035] px-3 py-2">5 documents complete</span>
            </div>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function OrganizationValueVisual(): JSX.Element {
  return (
    <div className="dia-org-visual relative min-h-[390px] overflow-hidden lg:min-h-[520px]" aria-hidden="true">
      <svg className="dia-org-lines absolute inset-0 h-full w-full" viewBox="0 0 760 520" preserveAspectRatio="none">
        <path d="M380 78 L76 154 L76 366 L380 442 L684 366 L684 154 Z" />
        <path d="M380 260 L380 78 M380 260 L76 154 M380 260 L684 154 M380 260 L76 366 M380 260 L380 442 M380 260 L684 366" />
        <path d="M76 154 L684 154 M76 366 L684 366" />
      </svg>

      {organizationNodes.map((label, index) => (
        <div key={label} className={`dia-org-node dia-org-node-${index + 1}`}>
          <div className="dia-org-stack">
            <span className="dia-org-stack-line dia-org-stack-line-pink" />
            <span className="dia-org-stack-line dia-org-stack-line-pink" />
            <span className="dia-org-stack-line dia-org-stack-line-green" />
            <span className="dia-org-stack-line dia-org-stack-line-green" />
          </div>
          <p>{label}</p>
        </div>
      ))}

      <div className="dia-org-review-card absolute left-1/2 top-1/2 w-[min(84%,430px)] -translate-x-1/2 -translate-y-1/2 bg-[#f8f8f1] text-[#343445] shadow-[0_20px_0_rgba(18,18,28,0.2)]">
        <div className="border-b border-[#343445]/10 px-4 py-2 font-mono text-[10px] font-semibold text-[#343445]/62">
          evidence-backed.workflow
        </div>
        <div className="grid grid-cols-[56px_1fr_42px] text-xs font-semibold">
          <span className="bg-[#ffd2fb] px-4 py-2 font-mono text-[#343445]/70">01</span>
          <span className="bg-[#ffd2fb]/75 px-4 py-2">Finding verified</span>
          <span className="bg-[#ffd2fb] px-4 py-2 text-center">+</span>
          <span className="bg-[#b7ffd0] px-4 py-2 font-mono text-[#343445]/70">02</span>
          <span className="bg-[#b7ffd0]/75 px-4 py-2">Evidence cited</span>
          <span className="bg-[#b7ffd0] px-4 py-2 text-center">+</span>
          <span className="bg-[#b7ffd0] px-4 py-2 font-mono text-[#343445]/70">03</span>
          <span className="bg-[#b7ffd0]/75 px-4 py-2">Reviewer approved</span>
          <span className="bg-[#b7ffd0] px-4 py-2 text-center">+</span>
        </div>
        <div className="space-y-3 px-4 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-4 w-4 shrink-0 bg-[#3DE9A0]" />
            <div>
              <p className="text-[11px] font-black">DIA <span className="font-medium text-[#343445]/52">workflow</span></p>
              <p className="mt-1 text-xs leading-5 text-[#343445]/74">
                Every finding links to source evidence, reviewer status, and the document it came from.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <span className="mt-1 h-4 w-4 shrink-0 bg-[#ffd2fb]" />
            <div>
              <p className="text-[11px] font-black">Team <span className="font-medium text-[#343445]/52">review</span></p>
              <p className="mt-1 text-xs leading-5 text-[#343445]/74">
                Legal, finance, risk, and operations work from the same cited decision trail.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default async function HomePage(): Promise<JSX.Element> {
  const supabaseConfig = getOptionalSupabasePublicConfig();
  const user = supabaseConfig ? await getCurrentUser() : null;
  const initialAuthenticated = Boolean(user);

  return (
    <main className="dia-grid min-h-screen overflow-x-hidden bg-[#f8f8f1] text-[#161616]">
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 pb-0 pt-0 md:px-8">
        <div className="dia-floating-header fixed inset-x-0 top-0 z-50">
          <LandingScrollButton
            targetId="workflow-title"
            className="dia-floating-announcement relative flex min-h-10 w-full items-center justify-center gap-3 bg-[#3DE9A0] px-4 py-2 text-center font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#173629] transition hover:bg-[#2fdb94] md:text-xs"
          >
            <SearchCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Introducing cited matrix review: DIA now follows every source.</span>
            <span className="hidden whitespace-nowrap underline decoration-[#173629]/40 underline-offset-4 sm:inline">Learn More -&gt;</span>
          </LandingScrollButton>

          <header className="dia-floating-nav relative flex min-h-[72px] items-center justify-between gap-4 border-b border-[#161616]/12 bg-[#f8f8f1]/96 px-4 py-3 backdrop-blur md:px-8 xl:px-12">
            <Link href="/" className="flex min-w-0 items-center gap-3" aria-label="Document Intelligence home">
              <BrandLogo />
              <span className="sr-only">Document Intelligence</span>
            </Link>

            <nav className="hidden items-center justify-center gap-10 lg:flex xl:gap-12" aria-label="Landing navigation">
              {landingNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <LandingScrollButton
                    key={item.targetId}
                    targetId={item.targetId}
                    className="inline-flex items-center gap-2 font-mono text-sm font-medium uppercase tracking-[0.16em] text-[#343445] transition hover:text-[#161616]"
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {item.label}
                  </LandingScrollButton>
                );
              })}
            </nav>

            <nav className="flex shrink-0 items-center gap-1 sm:gap-0" aria-label="Account">
              <HomeAuthActions config={supabaseConfig} initialAuthenticated={initialAuthenticated} variant="nav" />
            </nav>
          </header>
        </div>

        <div className="h-[112px] shrink-0" aria-hidden="true" />

        <section
          id="setup"
          className="dia-greptile-hero relative left-1/2 min-h-[calc(100svh-112px)] w-screen -translate-x-1/2 overflow-hidden px-4 py-8 md:px-8 lg:py-10 xl:px-12"
          aria-labelledby="hero-title"
        >
          <div className="relative z-10 grid min-h-[calc(100svh-220px)] w-full max-w-none items-center justify-items-start gap-12 py-6 lg:grid-cols-[minmax(0,0.82fr)_minmax(500px,1.08fr)] lg:gap-16 lg:py-10 xl:gap-20">
            <div className="w-full max-w-[730px] text-left">
              <h1
                id="hero-title"
                className="max-w-5xl text-[clamp(3.5rem,7.3vw,7.4rem)] font-black leading-[0.86] tracking-normal text-[#343445]"
              >
                Private Document Intelligence.
              </h1>

              <p className="mt-8 max-w-2xl text-xl font-normal leading-tight text-[#343445] md:text-3xl md:leading-tight">
                Agentic workflows that turn contracts, credit files, invoices, and business documents into cited findings,
                reviewable matrices, and human-approved reports.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-start gap-3">
                <HomeAuthActions config={supabaseConfig} initialAuthenticated={initialAuthenticated} variant="hero" />
              </div>

              {!supabaseConfig ? (
                <p className="mt-6 max-w-xl border border-[#343445]/14 bg-[#f6f4ee]/80 px-4 py-3 text-sm font-medium leading-6 text-[#343445]/70">
                  Add Supabase keys in <span className="font-mono text-xs">.env.local</span> to enable sign up and log in locally.
                </p>
              ) : null}

              <div className="dia-hero-divider mt-10 h-8 w-full max-w-3xl border-y border-[#343445]/12" aria-hidden="true" />

              <p className="mt-5 max-w-xl font-mono text-[11px] font-medium uppercase tracking-[0.24em] text-[#343445]/48">
                Built for legal, finance, compliance, and operations teams
              </p>
            </div>

            <DocumentIntelligenceVisual />
          </div>
        </section>

        <section
          className="dia-source-sets-band relative left-1/2 w-screen -translate-x-1/2 overflow-hidden border-y border-[#343445]/14 text-[#343445]"
          aria-labelledby="source-sets-title"
        >
          <div className="dia-source-top-hatch relative z-10 h-7 border-b border-[#343445]/14" aria-hidden="true" />
          <div className="dia-source-network" aria-hidden="true" />
          <div className="dia-source-header relative z-10 pt-16 lg:pt-20">
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_180px] lg:items-start">
              <div>
                <h2 id="source-sets-title" className="max-w-4xl text-4xl font-black leading-none md:text-5xl">
                  High-Stakes Source Sets
                </h2>
                <p className="mt-4 max-w-3xl text-lg font-medium leading-8 text-[#343445]/78">
                  Built for legal, finance, compliance, and operations document sets.
                </p>
              </div>
              <LandingScrollButton
                targetId="workflow-title"
                className="dia-source-learn-more inline-flex h-12 items-center justify-center justify-self-start bg-[#343445] px-8 text-sm font-semibold text-[#f8f8f1] transition hover:bg-[#161616] lg:mt-1 lg:justify-self-end"
              >
                Learn more
              </LandingScrollButton>
            </div>
          </div>

          <div className="dia-source-ruler relative z-10 mt-12 h-8 border-y border-[#343445]/12 md:mt-14" aria-hidden="true" />

          <div className="dia-source-carousel relative z-10 overflow-hidden border-y border-[#343445]/16">
            <div className="dia-source-carousel-track">
              {[0, 1].map((groupIndex) => (
                <div
                  key={groupIndex}
                  className="dia-source-carousel-group"
                  aria-hidden={groupIndex === 1 ? "true" : undefined}
                >
                  {documentTypeRail.map((item, index) => (
                    <article key={`${groupIndex}-${item.title}`} className="dia-source-card">
                      <p className="font-mono text-xs text-[#343445]/52">{String(index + 1).padStart(2, "0")}</p>
                      <h3 className="mt-3 text-2xl font-black leading-tight">{item.title}</h3>
                      <p className="mt-3 text-sm leading-6 text-[#343445]/72">{item.text}</p>
                    </article>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="dia-source-hatch relative z-10 h-28 border-b border-[#343445]/14 md:h-32" aria-hidden="true" />
        </section>

        <section
          id="how-it-works"
          className="dia-agent-band relative left-1/2 w-screen -translate-x-1/2 py-14 text-[#ffd2fb] lg:py-20"
          aria-labelledby="workflow-title"
        >
          <div className="mx-auto max-w-7xl px-4 md:px-8">
            <div className="grid gap-8 lg:grid-cols-[1fr_220px] lg:items-start">
              <div>
                <p className="text-xl font-mono uppercase text-[#ffd2fb]/80">[ AGENT ]</p>
                <h2 id="workflow-title" className="mt-6 max-w-4xl text-4xl font-black leading-[0.95] md:text-6xl">
                  How DIA reviews every document set
                </h2>
                <p className="mt-5 max-w-5xl text-lg leading-8 text-[#ffd2fb]/78">
                  DIA builds a private evidence index from your documents, runs retrieval and checklist agents over that
                  evidence, then stores cited findings humans can approve, reject, compare, and measure.
                </p>
              </div>

              <LandingScrollButton
                targetId="adaptive-title"
                className="inline-flex h-12 items-center justify-center justify-self-start bg-[#ffd2fb] px-8 text-sm font-semibold text-[#372940] transition hover:bg-[#f8f8f1] lg:justify-self-end"
                style={{ clipPath: "polygon(10% 0, 90% 0, 100% 50%, 90% 100%, 10% 100%, 0 50%)" }}
              >
                Learn more
              </LandingScrollButton>
            </div>

            <div className="relative my-12 border-t border-[#ffd2fb]/18">
              <div className="dia-agent-ruler h-8 border-b border-[#ffd2fb]/12" />
              <p className="absolute left-1/2 top-4 -translate-x-1/2 border border-[#ffd2fb]/18 bg-[#6a6075] px-3 py-1 font-mono text-xs uppercase text-[#f8f8f1]">
                How it works
              </p>
            </div>

            <div className="grid gap-8 lg:grid-cols-3">
              {howItWorksCards.map((item) => (
                <article key={item.step}>
                  <HowItWorksGraphic variant={item.variant} />
                  <p className="mt-6 font-mono text-sm uppercase text-[#b7ffd0]">{item.step}</p>
                  <h3 className="mt-3 text-3xl font-black leading-tight text-[#ffd2fb]">{item.title}</h3>
                  <p className="mt-3 text-sm leading-6 text-[#ffd2fb]/68">{item.text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-[#161616]/15 py-12 lg:py-16" aria-labelledby="adaptive-title">
          <div className="flex flex-col gap-5">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase text-[#35404a]/75">Adapts to the review workflow</p>
              <h2 id="adaptive-title" className="mt-4 text-3xl font-black leading-tight md:text-5xl">
                Reusable playbooks, project matrices, and report-grade outputs.
              </h2>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              {adaptationPanels.map((panel) => {
                const Icon = panel.icon;
                return (
                  <article key={panel.title} className="min-h-[360px] border border-[#161616]/15 bg-[#f8f8f1]/88 p-6">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-semibold uppercase text-[#35404a]/75">{panel.eyebrow}</p>
                      <Icon className="h-6 w-6 text-[#161616]" aria-hidden="true" />
                    </div>
                    <h3 className="mt-12 max-w-xl text-3xl font-black leading-tight">{panel.title}</h3>
                    <p className="mt-5 max-w-xl text-sm leading-6 text-[#161616]/62">{panel.text}</p>
                    <div className="mt-8 grid gap-2">
                      {panel.bullets.map((bullet) => (
                        <p key={bullet} className="border border-[#161616]/12 bg-white/40 px-3 py-2 text-sm font-semibold">
                          {bullet}
                        </p>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="grid gap-5 lg:grid-cols-[0.82fr_1.18fr]">
              <div className="border border-[#161616]/15 p-6">
                <SquareStack className="h-6 w-6 text-[#161616]" aria-hidden="true" />
                <h3 className="mt-8 text-3xl font-black leading-tight">Project-level intelligence, not one-file chat.</h3>
                <p className="mt-5 text-sm leading-6 text-[#161616]/62">
                  Projects group related files so teams can analyze a transaction, audit, diligence file, or client
                  workspace as one review surface.
                </p>
                <div className="mt-8 grid gap-3 sm:grid-cols-2">
                  <p className="border border-[#161616]/12 p-3 text-sm font-semibold">
                    <GitBranch className="mb-3 h-5 w-5" aria-hidden="true" />
                    Trace every matrix cell
                  </p>
                  <p className="border border-[#161616]/12 p-3 text-sm font-semibold">
                    <Table2 className="mb-3 h-5 w-5" aria-hidden="true" />
                    Compare documents by question
                  </p>
                </div>
              </div>

              <div className="min-w-0 border border-[#161616] bg-[#161616] p-4 text-[#f8f8f1]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f8f8f1]/18 pb-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase text-[#3DE9A0]">Matrix preview</p>
                    <h3 className="mt-2 text-xl font-black">Document x checklist review</h3>
                  </div>
                  <p className="border border-[#3DE9A0]/40 px-3 py-1 text-xs font-semibold text-[#3DE9A0]">Citation-backed</p>
                </div>
                <div className="mt-4 grid gap-3 md:hidden">
                  {matrixPreviewRows.map((row) => (
                    <div key={row.document} className="border border-[#f8f8f1]/14 p-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-semibold">{row.document}</p>
                        <span className="shrink-0 border border-[#3DE9A0]/30 bg-[#3DE9A0]/10 px-2 py-1 text-xs text-[#3DE9A0]">
                          {row.status}
                        </span>
                      </div>
                      <p className="mt-4 text-sm text-[#f8f8f1]/72">{row.finding}</p>
                      <p className="mt-3 text-xs text-[#f8f8f1]/45">{row.evidence}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-4 hidden w-full max-w-full overflow-x-auto md:block">
                  <table className="min-w-full text-left text-sm">
                    <thead className="text-[#f8f8f1]/50">
                      <tr className="border-b border-[#f8f8f1]/14">
                        <th className="whitespace-nowrap py-3 pr-5 font-semibold">Document</th>
                        <th className="whitespace-nowrap px-5 py-3 font-semibold">Finding</th>
                        <th className="whitespace-nowrap px-5 py-3 font-semibold">Status</th>
                        <th className="whitespace-nowrap py-3 pl-5 font-semibold">Evidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {matrixPreviewRows.map((row) => (
                        <tr key={row.document} className="border-b border-[#f8f8f1]/10 last:border-b-0">
                          <td className="whitespace-nowrap py-4 pr-5 font-semibold">{row.document}</td>
                          <td className="min-w-52 px-5 py-4 text-[#f8f8f1]/72">{row.finding}</td>
                          <td className="whitespace-nowrap px-5 py-4">
                            <span className="border border-[#3DE9A0]/30 bg-[#3DE9A0]/10 px-2 py-1 text-xs text-[#3DE9A0]">
                              {row.status}
                            </span>
                          </td>
                          <td className="whitespace-nowrap py-4 pl-5 text-[#f8f8f1]/72">{row.evidence}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="pb-14 lg:pb-20" aria-labelledby="faq-title">
          <div className="grid gap-8 border-y border-[#161616]/15 py-10 lg:grid-cols-[0.55fr_1fr] lg:items-start">
            <div>
              <p className="text-xs font-semibold uppercase text-[#35404a]/75">FAQ</p>
              <h2 id="faq-title" className="mt-4 max-w-xl text-3xl font-black leading-tight md:text-5xl">
                Private documents in. Cited work products out.
              </h2>
            </div>
            <div className="divide-y divide-[#161616]/15 border-t border-[#161616]/15">
              {faqItems.map((item) => (
                <div key={item.question} className="py-5">
                  <h3 className="text-lg font-black">{item.question}</h3>
                  <p className="mt-3 text-sm leading-6 text-[#161616]/62">{item.answer}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          className="dia-org-value-section relative left-1/2 w-screen -translate-x-1/2 overflow-hidden border-y border-[#d7ffab]/14 px-4 py-14 text-[#eaff97] md:px-8 lg:py-20 xl:px-16"
          aria-labelledby="org-value-title"
        >
          <div className="relative z-10 mx-auto grid max-w-7xl gap-10 lg:grid-cols-[0.92fr_1.08fr] lg:items-center">
            <div>
              <p className="font-mono text-sm uppercase text-[#d7ffab]/82">[OPERATIONAL VALUE]</p>
              <h2 id="org-value-title" className="mt-6 max-w-4xl text-4xl font-black leading-[0.95] md:text-6xl">
                Operational value for every document-heavy team.
              </h2>
              <p className="mt-6 max-w-2xl text-lg font-medium leading-8 text-[#f8f8f1]/74">
                Every organization runs on documents, decisions, approvals, and evidence. DIA turns contracts, invoices,
                credit files, board packs, and vendor documents into cited findings, assigned review states, project
                matrices, and audit-ready outputs that teams can trust.
              </p>

              <div className="mt-8 flex flex-wrap gap-3">
                <LandingScrollButton
                  targetId="workflow-title"
                  className="dia-org-primary-action inline-flex h-12 items-center justify-center bg-[#d7ffab] px-7 text-sm font-semibold text-[#262638] transition hover:bg-[#f8f8f1]"
                >
                  See workflow
                </LandingScrollButton>
                <LandingScrollButton
                  targetId="adaptive-title"
                  className="dia-org-secondary-action inline-flex h-12 items-center justify-center border border-[#d7ffab]/75 px-7 text-sm font-semibold text-[#d7ffab] transition hover:border-[#f8f8f1] hover:text-[#f8f8f1]"
                >
                  Explore matrix
                </LandingScrollButton>
              </div>

            </div>

            <OrganizationValueVisual />
          </div>
        </section>
      </div>
    </main>
  );
}
