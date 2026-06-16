"use client";

import { useEffect, useMemo } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";
import type { SupabasePublicConfig } from "@/lib/env";

type SupabaseSessionSyncProps = {
  config: SupabasePublicConfig;
};

async function syncSession(accessToken: string, refreshToken: string, expiresIn: number): Promise<void> {
  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    credentials: "same-origin",
    body: JSON.stringify({
      accessToken,
      refreshToken,
      expiresIn
    })
  });

  if (!response.ok) {
    throw new Error("Session sync failed.");
  }
}

async function clearSession(): Promise<void> {
  await fetch("/api/auth/session", {
    method: "DELETE",
    credentials: "same-origin"
  });
}

export function SupabaseSessionSync({ config }: SupabaseSessionSyncProps): null {
  const supabase = useMemo(() => createSupabaseBrowserClient(config), [config]);

  useEffect(() => {
    let isMounted = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!isMounted) {
        return;
      }

      if (!data.session) {
        void clearSession();
        return;
      }

      void syncSession(data.session.access_token, data.session.refresh_token, data.session.expires_in).catch(() => {
        void clearSession();
      });
    });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) {
        void clearSession();
        return;
      }

      void syncSession(session.access_token, session.refresh_token, session.expires_in).catch(() => {
        void clearSession();
      });
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  return null;
}
