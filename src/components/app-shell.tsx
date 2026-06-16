import Link from "next/link";
import { FileSearch, FileUp, FolderOpen, Home, PanelRight, Plus, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";

type AppShellProps = {
  active: "home" | "upload" | "library" | "document";
  title: string;
  subtitle?: string;
  children: React.ReactNode;
};

const navItems = [
  { href: "/dashboard", label: "Operations", icon: Home, key: "home" },
  { href: "/library", label: "Library", icon: FolderOpen, key: "library" }
] as const;

export function AppShell({ active, children }: AppShellProps): JSX.Element {
  return (
    <div className="min-h-screen bg-[#f6f5f2] text-[#1f1f1d]">
      <div className="grid min-h-screen md:grid-cols-[256px_1fr]">
        <aside className="hidden border-r border-stone-200 bg-[#faf9f6] md:flex md:flex-col">
          <div className="border-b border-stone-200 px-3 py-4">
            <Link href="/dashboard" className="block rounded-xl border border-stone-200 bg-white px-2.5 py-3 shadow-sm transition hover:border-stone-300">
              <div className="flex items-center gap-2.5">
                <BrandLogo />
                <div className="min-w-0">
                  <p className="whitespace-nowrap text-[13px] font-semibold leading-4 text-stone-950">Document Intelligence</p>
                  <p className="whitespace-nowrap text-[11px] leading-4 text-stone-500">Private document operations</p>
                </div>
              </div>
            </Link>
          </div>

          <div className="px-3 pt-4">
            <Link
              href="/upload"
              className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm font-medium transition ${
                active === "upload"
                  ? "border-stone-950 bg-stone-950 text-white"
                  : "border-stone-200 bg-white text-stone-800 shadow-sm hover:border-stone-300 hover:bg-stone-50"
              }`}
            >
              <span className="flex items-center gap-3">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Start new intake
              </span>
              <FileUp className={active === "upload" ? "h-4 w-4 text-white" : "h-4 w-4 text-stone-500"} aria-hidden="true" />
            </Link>
          </div>

          <nav className="flex-1 space-y-6 px-3 py-4 text-sm">

            <div>
              <p className="mb-2 px-3 text-xs font-medium text-stone-500">Workspace</p>
              <div className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = active === item.key || (active === "document" && item.key === "library");
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-3 rounded-lg px-3 py-2 transition ${
                        isActive ? "bg-stone-200 text-stone-950" : "text-stone-600 hover:bg-stone-100 hover:text-stone-950"
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 px-3 text-xs font-medium text-stone-500">Pipeline</p>
              <div className="space-y-1 text-stone-500">
                <div className="flex items-center gap-3 rounded-xl px-3 py-2">
                  <FileSearch className="h-4 w-4" aria-hidden="true" />
                  OCR and extraction
                </div>
                <div className="flex items-center gap-3 rounded-xl px-3 py-2">
                  <PanelRight className="h-4 w-4" aria-hidden="true" />
                  Versioned artifacts
                </div>
              </div>
            </div>
          </nav>

          <div className="border-t border-stone-200 p-3">
            <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 text-sm font-medium text-stone-950">
                <ShieldCheck className="h-4 w-4 text-stone-500" aria-hidden="true" />
                Private workspace
              </div>
              <p className="mt-2 text-xs leading-5 text-stone-500">
                Authenticated intake, ownership checks, short-lived access, and auditable workflow transitions.
              </p>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-col">
          <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        </div>
      </div>
    </div>
  );
}
