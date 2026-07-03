"use client";

import { useEffect, useMemo } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";
import { clearSupabaseSession, syncSupabaseSession } from "@/lib/client/auth-session";
import type { SupabasePublicConfig } from "@/lib/env";

type SupabaseSessionSyncProps = {
  config: SupabasePublicConfig;
};

export function SupabaseSessionSync({ config }: SupabaseSessionSyncProps): null {
  const supabase = useMemo(() => createSupabaseBrowserClient(config), [config]);

  useEffect(() => {
    let isMounted = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!isMounted) {
        return;
      }

      if (!data.session) {
        void clearSupabaseSession();
        return;
      }

      void syncSupabaseSession(data.session.access_token, data.session.refresh_token, data.session.expires_in).catch(() => {
        void clearSupabaseSession();
      });
    });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) {
        void clearSupabaseSession();
        return;
      }

      void syncSupabaseSession(session.access_token, session.refresh_token, session.expires_in).catch(() => {
        void clearSupabaseSession();
      });
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  return null;
}
