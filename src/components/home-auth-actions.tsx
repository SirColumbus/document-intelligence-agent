"use client";

import type { Session } from "@supabase/supabase-js";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LandingScrollButton } from "@/components/landing-scroll-button";
import { createSupabaseBrowserClient } from "@/lib/auth/supabase-browser";
import { syncSupabaseSession } from "@/lib/client/auth-session";
import type { SupabasePublicConfig } from "@/lib/env";

type AuthStatus = "anonymous" | "authenticated" | "checking";
type HomeAuthActionsVariant = "hero" | "nav";
const SESSION_CHECK_TIMEOUT_MS = 600;

type HomeAuthActionsProps = {
  config: SupabasePublicConfig | null;
  initialAuthenticated: boolean;
  variant: HomeAuthActionsVariant;
};

function getInitialStatus(config: SupabasePublicConfig | null, initialAuthenticated: boolean): AuthStatus {
  if (!config) {
    return "anonymous";
  }

  return initialAuthenticated ? "authenticated" : "checking";
}

function getLoadingPlaceholder(variant: HomeAuthActionsVariant): JSX.Element {
  const className =
    variant === "nav"
      ? "h-10 w-[150px] rounded-full border border-[#161616]/10 bg-[#161616]/5"
      : "h-[48px] w-[252px] border border-[#343445]/10 bg-[#343445]/5";

  return <div aria-hidden="true" className={className} />;
}

function getMissingBrowserSessionStatus(initialAuthenticated: boolean): AuthStatus {
  return initialAuthenticated ? "authenticated" : "anonymous";
}

async function syncVerifiedSession(session: Session | null, initialAuthenticated: boolean): Promise<AuthStatus> {
  if (!session) {
    return getMissingBrowserSessionStatus(initialAuthenticated);
  }

  await syncSupabaseSession(session.access_token, session.refresh_token, session.expires_in);
  return "authenticated";
}

function getSessionWithTimeout(supabase: ReturnType<typeof createSupabaseBrowserClient>): Promise<Session | null> {
  return Promise.race([
    supabase.auth.getSession().then(({ data }) => data.session),
    new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), SESSION_CHECK_TIMEOUT_MS);
    })
  ]);
}

export function HomeAuthActions({ config, initialAuthenticated, variant }: HomeAuthActionsProps): JSX.Element {
  const supabase = useMemo(() => (config ? createSupabaseBrowserClient(config) : null), [config]);
  const [status, setStatus] = useState<AuthStatus>(() => getInitialStatus(config, initialAuthenticated));

  useEffect(() => {
    if (!supabase) {
      return;
    }

    let isMounted = true;

    function applyVerifiedSession(session: Session | null): void {
      void syncVerifiedSession(session, initialAuthenticated)
        .then((nextStatus) => {
          if (isMounted) {
            setStatus(nextStatus);
          }
        })
        .catch(() => {
          if (isMounted) {
            setStatus(getMissingBrowserSessionStatus(initialAuthenticated));
          }
        });
    }

    void getSessionWithTimeout(supabase)
      .then((session) => {
        applyVerifiedSession(session);
      })
      .catch(() => {
        if (isMounted) {
          setStatus(getMissingBrowserSessionStatus(initialAuthenticated));
        }
      });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        if (isMounted) {
          setStatus("anonymous");
        }
        return;
      }

      if (!session) {
        if (isMounted) {
          setStatus(getMissingBrowserSessionStatus(initialAuthenticated));
        }
        return;
      }

      applyVerifiedSession(session);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [initialAuthenticated, supabase]);

  if (status === "checking") {
    return getLoadingPlaceholder(variant);
  }

  if (variant === "nav") {
    return status === "authenticated" ? (
      <Link
        href="/dashboard"
        className="dia-hero-secondary-action inline-flex h-[54px] whitespace-nowrap items-center gap-2 bg-[#3DE9A0] px-6 text-sm font-semibold text-[#082115] transition hover:bg-[#2fdb94]"
      >
        Dashboard
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    ) : (
      <>
        {config ? (
          <Link
            href="/auth?mode=login"
            className="dia-hero-primary-action inline-flex h-[54px] whitespace-nowrap items-center bg-[#343445] px-5 text-sm font-semibold text-[#f8f8f1] transition hover:bg-[#1f1f2c] sm:px-7"
          >
            Login
          </Link>
        ) : (
          <LandingScrollButton
            targetId="setup"
            className="dia-hero-primary-action inline-flex h-[54px] whitespace-nowrap items-center bg-[#343445] px-5 text-sm font-semibold text-[#f8f8f1] transition hover:bg-[#1f1f2c] sm:px-7"
          >
            Login
          </LandingScrollButton>
        )}
        {config ? (
          <Link
            href="/auth?mode=signup"
            className="dia-hero-secondary-action inline-flex h-[54px] whitespace-nowrap items-center bg-[#3DE9A0] px-5 text-sm font-semibold text-[#082115] transition hover:bg-[#2fdb94] sm:px-7"
          >
            Sign Up
          </Link>
        ) : (
          <LandingScrollButton
            targetId="setup"
            className="dia-hero-secondary-action inline-flex h-[54px] whitespace-nowrap items-center bg-[#3DE9A0] px-5 text-sm font-semibold text-[#082115] transition hover:bg-[#2fdb94] sm:px-7"
          >
            Sign Up
          </LandingScrollButton>
        )}
      </>
    );
  }

  return status === "authenticated" ? (
    <>
      <Link
        href="/dashboard/documents"
        className="dia-hero-primary-action inline-flex h-12 items-center gap-2 bg-[#343445] px-6 text-sm font-semibold text-[#f6f4ee] transition hover:bg-[#1f1f2c]"
      >
        View documents
      </Link>
      <Link
        href="/dashboard"
        className="dia-hero-secondary-action inline-flex h-12 items-center gap-2 bg-[#3DE9A0] px-6 text-sm font-semibold text-[#082115] transition hover:bg-[#2fdb94]"
      >
        Open dashboard
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </>
  ) : (
    <>
      {config ? (
        <Link
          href="/auth?mode=login"
          className="dia-hero-primary-action inline-flex h-12 items-center gap-2 bg-[#343445] px-6 text-sm font-semibold text-[#f6f4ee] transition hover:bg-[#1f1f2c]"
        >
          Login
        </Link>
      ) : (
        <LandingScrollButton
          targetId="setup"
          className="dia-hero-primary-action inline-flex h-12 items-center gap-2 bg-[#343445] px-6 text-sm font-semibold text-[#f6f4ee] transition hover:bg-[#1f1f2c]"
        >
          Login
        </LandingScrollButton>
      )}
      {config ? (
        <Link
          href="/auth?mode=signup"
          className="dia-hero-secondary-action inline-flex h-12 items-center gap-2 bg-[#3DE9A0] px-6 text-sm font-semibold text-[#082115] transition hover:bg-[#2fdb94]"
        >
          Sign Up
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      ) : (
        <LandingScrollButton
          targetId="setup"
          className="dia-hero-secondary-action inline-flex h-12 items-center gap-2 bg-[#3DE9A0] px-6 text-sm font-semibold text-[#082115] transition hover:bg-[#2fdb94]"
        >
          Sign Up
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </LandingScrollButton>
      )}
    </>
  );
}
