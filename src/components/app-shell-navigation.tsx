"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { FileText, FolderOpen } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { prefetchRouteHref } from "@/components/route-intent-link";

type AppShellActiveKey = "home" | "projects" | "upload" | "library" | "documents" | "document" | "matrix" | "runs" | "settings";

type AppShellNavigationProps = {
  enableWarmup?: boolean;
  fallbackActive: AppShellActiveKey;
  navCounts?: {
    documents?: number;
  };
};

const workspaceNavItems = [
  { id: "projects", href: "/dashboard/projects", label: "Projects", icon: FolderOpen, activeKey: "projects", countKey: null, disabled: false },
  { id: "documents", href: "/dashboard/documents", label: "Documents", icon: FileText, activeKey: "documents", countKey: "documents", disabled: false }
] as const;

const WARMED_WORKSPACE_HREFS = ["/dashboard/projects", "/dashboard/documents"] as const;

function getActiveFromPath(pathname: string | null, fallbackActive: AppShellActiveKey): AppShellActiveKey {
  if (!pathname) {
    return fallbackActive;
  }

  if (pathname === "/dashboard/runs" || pathname.startsWith("/dashboard/runs/")) {
    return "runs";
  }

  if (pathname === "/dashboard/documents" || pathname === "/dashboard/pipelines") {
    return "documents";
  }

  if (pathname.startsWith("/dashboard/documents/") || pathname.startsWith("/dashboard/pipelines/")) {
    return "document";
  }

  if (pathname === "/dashboard/projects" || pathname.startsWith("/dashboard/projects/")) {
    return "projects";
  }

  if (pathname === "/upload" || pathname.startsWith("/upload/")) {
    return "documents";
  }

  if (pathname === "/library" || pathname.startsWith("/library/")) {
    return "documents";
  }

  if (pathname === "/documents" || pathname.startsWith("/documents/")) {
    return "document";
  }

  if (pathname === "/matrix" || pathname.startsWith("/matrix/")) {
    return "matrix";
  }

  if (pathname === "/settings" || pathname.startsWith("/settings/")) {
    return "settings";
  }

  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
    return "home";
  }

  return fallbackActive;
}

type NavigationItem = (typeof workspaceNavItems)[number];

function isNavigationItemActive(active: AppShellActiveKey, item: NavigationItem): boolean {
  return (
    active === item.activeKey ||
    ((active === "document" || active === "library") && item.id === "documents")
  );
}

function NavigationLink({
  active,
  item,
  navCounts,
  onNavigate,
  onPrefetch
}: {
  active: AppShellActiveKey;
  item: NavigationItem;
  navCounts?: AppShellNavigationProps["navCounts"];
  onNavigate: (href: string, event: MouseEvent<HTMLAnchorElement>) => void;
  onPrefetch: (href: string) => void;
}): JSX.Element {
  const Icon = item.icon;
  const isActive = isNavigationItemActive(active, item);
  const count = item.countKey ? navCounts?.[item.countKey] : undefined;
  const className = `flex items-center gap-3 rounded-lg border px-2.5 py-2 text-[13px] transition focus:outline-none focus-visible:border-blue-600 focus-visible:bg-white ${
    isActive
      ? "border-blue-600 bg-white text-slate-950 shadow-sm"
      : "border-transparent text-slate-600 hover:bg-white/70 hover:text-slate-950"
  }`;

  if (item.disabled || !item.href) {
    return (
      <button
        key={item.id}
        type="button"
        disabled
        aria-disabled="true"
        className={`${className} w-full cursor-not-allowed opacity-60 hover:bg-transparent hover:text-slate-600`}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
      </button>
    );
  }

  return (
    <Link
      key={item.id}
      href={item.href}
      prefetch={false}
      onFocus={() => onPrefetch(item.href)}
      onPointerDown={() => onPrefetch(item.href)}
      onPointerEnter={() => onPrefetch(item.href)}
      onClick={(event) => onNavigate(item.href, event)}
      aria-current={isActive ? "page" : undefined}
      className={className}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {typeof count === "number" && count > 0 ? (
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
          {count}
        </span>
      ) : null}
    </Link>
  );
}

function shouldOptimisticallyNavigate(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    (event.currentTarget.target === "" || event.currentTarget.target === "_self")
  );
}

export function AppShellNavigation({ enableWarmup = false, fallbackActive, navCounts }: AppShellNavigationProps): JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const previousPathname = useRef(pathname);
  const optimisticResetTimer = useRef<number | null>(null);
  const [optimisticPathname, setOptimisticPathname] = useState<string | null>(null);
  const active = getActiveFromPath(optimisticPathname ?? pathname, fallbackActive);

  useEffect(() => {
    if (previousPathname.current === pathname) {
      return;
    }

    previousPathname.current = pathname;

    if (optimisticResetTimer.current !== null) {
      window.clearTimeout(optimisticResetTimer.current);
      optimisticResetTimer.current = null;
    }

    const clearOptimisticPathname = window.setTimeout(() => {
      setOptimisticPathname(null);
    }, 0);

    return () => window.clearTimeout(clearOptimisticPathname);
  }, [pathname]);

  useEffect(() => () => {
    if (optimisticResetTimer.current !== null) {
      window.clearTimeout(optimisticResetTimer.current);
    }
  }, []);

  useEffect(() => {
    if (!enableWarmup) {
      return;
    }

    const warmupTimer = window.setTimeout(() => {
      for (const href of WARMED_WORKSPACE_HREFS) {
        prefetchRouteHref(href, (target) => router.prefetch(target));
      }
    }, 0);

    return () => window.clearTimeout(warmupTimer);
  }, [enableWarmup, router]);

  function prefetchNavigationHref(href: string): void {
    prefetchRouteHref(href, (target) => router.prefetch(target));
  }

  function handleNavigate(href: string, event: MouseEvent<HTMLAnchorElement>): void {
    if (shouldOptimisticallyNavigate(event)) {
      prefetchNavigationHref(href);

      if (optimisticResetTimer.current !== null) {
        window.clearTimeout(optimisticResetTimer.current);
      }

      setOptimisticPathname(href);
      optimisticResetTimer.current = window.setTimeout(() => {
        setOptimisticPathname(null);
        optimisticResetTimer.current = null;
      }, 5000);
    }
  }

  return (
    <>
      <nav className="flex-1 space-y-7 px-3 py-4 text-sm">
        <div>
          <p className="mb-3 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Workspace</p>
          <div className="space-y-1">
            {workspaceNavItems.map((item) => (
              <NavigationLink
                key={item.id}
                active={active}
                item={item}
                navCounts={navCounts}
                onNavigate={handleNavigate}
                onPrefetch={prefetchNavigationHref}
              />
            ))}
          </div>
        </div>
      </nav>
    </>
  );
}
