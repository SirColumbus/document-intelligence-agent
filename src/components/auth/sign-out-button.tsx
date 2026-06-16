"use client";

import { LogOut } from "lucide-react";
import { useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";
import type { SupabasePublicConfig } from "@/lib/env";

type SignOutButtonProps = {
  config: SupabasePublicConfig;
};

export function SignOutButton({ config }: SignOutButtonProps): JSX.Element {
  const supabase = useMemo(() => createSupabaseBrowserClient(config), [config]);
  const [isSigningOut, setIsSigningOut] = useState(false);

  async function handleSignOut(): Promise<void> {
    setIsSigningOut(true);
    try {
      await supabase.auth.signOut();
    } finally {
      await fetch("/api/auth/session", {
        method: "DELETE",
        credentials: "same-origin"
      }).catch(() => undefined);
      window.location.assign("/auth?mode=login");
    }
  }

  return (
    <button
      type="button"
      disabled={isSigningOut}
      onClick={() => void handleSignOut()}
      className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-xs text-stone-600 transition hover:bg-stone-50 hover:text-stone-950 disabled:cursor-not-allowed disabled:opacity-60"
    >
      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
      {isSigningOut ? "Signing out" : "Sign out"}
    </button>
  );
}
