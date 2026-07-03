"use client";

import { ChevronDown, FileText, LogOut } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";
import type { SupabasePublicConfig } from "@/lib/env";

export type AccountMenuUser = {
  name: string;
  email: string;
};

type AccountMenuProps = {
  account: AccountMenuUser;
  config: SupabasePublicConfig;
};

export function AccountMenu({ account, config }: AccountMenuProps): JSX.Element {
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const supabase = useMemo(() => createSupabaseBrowserClient(config), [config]);
  const [isOpen, setIsOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    function handlePointerDown(event: PointerEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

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
    <div ref={rootRef} className="relative">
      {isOpen ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Account actions"
          className="absolute bottom-full left-0 right-0 mb-2 overflow-hidden rounded-xl border border-stone-200 bg-white py-2 shadow-[0_12px_32px_rgba(0,0,0,0.12)]"
        >
          <div>
            <button
              type="button"
              role="menuitem"
              disabled={isSigningOut}
              onClick={() => void handleSignOut()}
              className="flex h-10 w-full items-center gap-3 px-3 text-left text-sm text-stone-950 transition hover:bg-stone-50 focus:bg-stone-50 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {isSigningOut ? "Logging out" : "Log out"}
            </button>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => setIsOpen((current) => !current)}
        className="flex min-h-[50px] w-full items-center gap-2 rounded-md bg-[#eeeeec] px-2 py-2 text-left transition hover:bg-[#e8e8e5] focus:outline-none focus-visible:ring-2 focus-visible:ring-stone-400"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-stone-300 bg-[#f7f7f5] text-stone-700">
          <FileText className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold leading-4 text-stone-950">{account.name}</span>
          <span className="mt-0.5 block truncate text-xs leading-4 text-stone-600">{account.email}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-stone-700 transition ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
    </div>
  );
}
