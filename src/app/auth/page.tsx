import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/app/auth/auth-form";
import { BrandLogo } from "@/components/brand-logo";
import { SupabaseSetupPanel } from "@/components/supabase-setup-panel";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { getOptionalSupabasePublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

type AuthPageProps = {
  searchParams: Promise<{
    mode?: string | string[];
  }>;
};

function getRequestedMode(mode: string | string[] | undefined): string | undefined {
  return Array.isArray(mode) ? mode[0] : mode;
}

function getAuthMode(mode: string | string[] | undefined): "login" | "signup" {
  const value = getRequestedMode(mode);
  return value === "signup" ? "signup" : "login";
}

function AuthProcessingVisual(): JSX.Element {
  return (
    <aside className="auth-system-visual hidden h-dvh min-h-dvh flex-1 items-center justify-center overflow-hidden bg-[#f6f5f2] lg:flex" aria-hidden="true">
      <div className="auth-system-tube">
        <div className="w-[290px] rounded-xl border border-stone-200 bg-white text-stone-950 shadow-sm">
          <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">Live processing</span>
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
          </div>
          <div className="p-4">
            <div className="auth-scan-window rounded-lg">
              <div className="auth-scan-line" />
              <div className="space-y-2">
                <div className="h-2 w-5/6 bg-stone-800" />
                <div className="h-2 w-full bg-stone-500" />
                <div className="h-2 w-2/3 bg-stone-300" />
              </div>
              <div className="mt-5 grid grid-cols-2 gap-2">
                <span className="h-12 rounded-md border border-emerald-200 bg-emerald-50" />
                <span className="h-12 rounded-md border border-stone-200 bg-stone-50" />
              </div>
            </div>
            <div className="mt-4 grid gap-2">
              {["Counterparty", "Payment terms", "Risk clause"].map((field) => (
                <div key={field} className="flex items-center justify-between rounded-md border border-stone-200 bg-stone-50 px-3 py-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-500">{field}</span>
                  <span className="h-1.5 w-10 rounded-full bg-emerald-500" />
                </div>
              ))}
            </div>
          </div>
        </div>

        <p className="auth-system-lockup">
          <span>Document</span>
          <span>Intelligence</span>
          <span>System</span>
        </p>
      </div>
    </aside>
  );
}

export default async function AuthPage({ searchParams }: AuthPageProps): Promise<JSX.Element> {
  const supabaseConfig = getOptionalSupabasePublicConfig();

  if (!supabaseConfig) {
    return (
      <main className="flex h-dvh min-h-dvh overflow-hidden bg-[#f6f5f2] text-stone-950">
        <section className="flex h-dvh min-h-dvh w-full items-center justify-center bg-[#161616] px-6 py-10 lg:w-[47%]">
          <SupabaseSetupPanel variant="auth" />
        </section>
        <AuthProcessingVisual />
      </main>
    );
  }

  const user = await getCurrentUser();
  if (user) {
    redirect("/dashboard");
  }

  const { mode } = await searchParams;
  if (getRequestedMode(mode) === "signin") {
    redirect("/auth?mode=login");
  }

  const authMode = getAuthMode(mode);
  const isSignUp = authMode === "signup";

  return (
    <main className="flex h-dvh min-h-dvh overflow-hidden bg-[#f6f5f2] text-stone-950">
      <section className="flex h-dvh min-h-dvh w-full items-center justify-center border-r border-[#2b2b2b] bg-[#161616] px-6 py-10 lg:w-[47%]">
        <div className="auth-form-frame min-h-[411px] w-full max-w-[380px] lg:-translate-y-10">
          <div className="flex flex-col justify-center">
            <Link href="/" className="mx-auto flex w-fit" aria-label="Document Intelligence home">
              <BrandLogo />
            </Link>

            <h1 className="mt-6 text-center text-[31px] font-semibold leading-none tracking-normal text-[#f3f3f3]">
              {isSignUp ? "Create an account" : "Log into your account"}
            </h1>
            <p className="mt-3 text-center text-[13px] font-normal text-[#a7a7a7]">
              {isSignUp ? "Already have an account? " : "Don't have an account? "}
              <Link
                href={isSignUp ? "/auth?mode=login" : "/auth?mode=signup"}
                className="font-semibold text-[#3DE99F] underline-offset-4 hover:underline"
              >
                {isSignUp ? "Login" : "Sign Up"}
              </Link>
            </p>

            <div className="mt-[52px]">
              <AuthForm config={supabaseConfig} mode={authMode} />
            </div>
          </div>
        </div>
      </section>

      <AuthProcessingVisual />
    </main>
  );
}
