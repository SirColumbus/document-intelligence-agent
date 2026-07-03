import { redirect } from "next/navigation";
import { Settings } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/supabase-server";

export const dynamic = "force-dynamic";

export default async function SettingsPage(): Promise<JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  return (
    <main className="min-h-screen bg-[#f6f5f2] text-[#1f1f1d]">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <section className="border-b border-stone-200 pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">System</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-[-0.02em] text-stone-950 md:text-4xl">Settings</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-600 md:text-base">
            Review workspace identity and system configuration entry points.
          </p>
        </section>

        <section className="mt-6 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-4 py-4">
            <div>
              <h2 className="text-base font-semibold text-stone-950">Account</h2>
              <p className="mt-1 text-sm text-stone-500">Signed-in workspace identity.</p>
            </div>
            <Settings className="h-5 w-5 text-stone-400" aria-hidden="true" />
          </div>
          <dl className="grid gap-4 px-4 py-4 md:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-400">Email</dt>
              <dd className="mt-2 break-words text-sm font-medium text-stone-950">{user.email ?? "Unavailable"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-400">User ID</dt>
              <dd className="mt-2 break-all text-sm font-medium text-stone-950">{user.id}</dd>
            </div>
          </dl>
        </section>
      </div>
    </main>
  );
}
