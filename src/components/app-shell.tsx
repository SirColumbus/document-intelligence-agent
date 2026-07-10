import Link from "next/link";
import { AppShellNavigation } from "@/components/app-shell-navigation";
import { AccountMenu, type AccountMenuUser } from "@/components/auth/account-menu";
import { BrandLogo } from "@/components/brand-logo";
import type { TrustedAuthUser } from "@/lib/auth/trusted-auth-headers";
import { getOptionalSupabasePublicConfig } from "@/lib/env";

type AppShellProps = {
  active: "home" | "upload" | "library" | "document" | "matrix";
  title: string;
  subtitle?: string;
  user?: TrustedAuthUser | null;
  navCounts?: {
    documents?: number;
  };
  children: React.ReactNode;
};

function readMetadataString(metadata: unknown, keys: string[]): string | null {
  if (!metadata || typeof metadata !== "object") {
    return null;
  }

  const record = metadata as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function formatFallbackName(email: string): string {
  const [localPart] = email.split("@");
  const cleaned = localPart.replace(/[._-]+/g, " ").trim();
  if (!cleaned) {
    return "Admin";
  }

  return cleaned
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getAccountUser(user: TrustedAuthUser | null | undefined): AccountMenuUser | null {
  if (!user?.email) {
    return null;
  }

  return {
    name: user.name ?? readMetadataString(user.user_metadata, ["name", "full_name", "display_name"]) ?? formatFallbackName(user.email),
    email: user.email
  };
}

export function AppShell({ active, children, navCounts, user }: AppShellProps): JSX.Element {
  const account = getAccountUser(user);
  const supabaseConfig = account ? getOptionalSupabasePublicConfig() : null;

  return (
    <div className="min-h-screen bg-[#f2f4f8] text-[#0f172a]">
      <div className="grid min-h-screen md:grid-cols-[200px_minmax(0,1fr)]">
        <aside className="hidden h-screen border-r border-stone-200 bg-[#faf9f6] md:sticky md:top-0 md:flex md:flex-col md:overflow-hidden">
          <div className="border-b border-stone-200 px-4 py-4">
            <Link href="/dashboard" className="flex items-center gap-3 rounded-lg transition hover:opacity-80">
              <BrandLogo />
              <div className="min-w-0">
                <p className="whitespace-nowrap text-[13px] font-semibold leading-4 text-slate-950">DIA</p>
                <p className="whitespace-nowrap text-[11px] leading-4 text-slate-500">Document</p>
                <p className="whitespace-nowrap text-[11px] leading-4 text-slate-500">Intelligence</p>
              </div>
            </Link>
          </div>

          <AppShellNavigation enableWarmup={Boolean(account)} fallbackActive={active} navCounts={navCounts} />

          {account && supabaseConfig ? (
            <div className="border-t border-stone-200 px-4 py-3">
              <AccountMenu account={account} config={supabaseConfig} />
            </div>
          ) : null}
        </aside>

        <div className="flex min-w-0 flex-col">
          <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        </div>
      </div>
    </div>
  );
}
