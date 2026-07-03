"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Clock3, FileText, Folder, FolderOpen, Grid2X2, Settings } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";

type AppShellActiveKey = "home" | "projects" | "upload" | "library" | "documents" | "document" | "matrix" | "runs" | "settings";

type AppShellNavigationProps = {
  enableWarmup?: boolean;
  fallbackActive: AppShellActiveKey;
  navCounts?: {
    documents?: number;
  };
};

const workspaceNavItems = [
  { id: "dashboard", href: null, label: "Dashboard", icon: Folder, activeKey: "home", countKey: null, disabled: true },
  { id: "projects", href: "/dashboard/projects", label: "Projects", icon: FolderOpen, activeKey: "projects", countKey: null, disabled: false },
  { id: "documents", href: "/dashboard/documents", label: "Documents", icon: FileText, activeKey: "documents", countKey: "documents", disabled: false },
  { id: "matrix", href: "/matrix", label: "MATRIX", icon: Grid2X2, activeKey: "matrix", countKey: null, disabled: false },
  { id: "runs", href: "/dashboard/runs", label: "Runs", icon: Clock3, activeKey: "runs", countKey: null, disabled: false }
] as const;

const systemNavItems = [
  { id: "settings", href: "/settings", label: "Settings", icon: Settings, activeKey: "settings", countKey: null, disabled: false }
] as const;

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

type NavigationItem = (typeof workspaceNavItems)[number] | (typeof systemNavItems)[number];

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
  onNavigate
}: {
  active: AppShellActiveKey;
  item: NavigationItem;
  navCounts?: AppShellNavigationProps["navCounts"];
  onNavigate: (href: string, event: MouseEvent<HTMLAnchorElement>) => void;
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

export function AppShellNavigation({ fallbackActive, navCounts }: AppShellNavigationProps): JSX.Element {
  const pathname = usePathname();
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

  function handleNavigate(href: string, event: MouseEvent<HTMLAnchorElement>): void {
    if (shouldOptimisticallyNavigate(event)) {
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
              <NavigationLink key={item.id} active={active} item={item} navCounts={navCounts} onNavigate={handleNavigate} />
            ))}
          </div>
        </div>

        <div>
          <p className="mb-3 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">System</p>
          <div className="space-y-1">
            {systemNavItems.map((item) => (
              <NavigationLink key={item.id} active={active} item={item} navCounts={navCounts} onNavigate={handleNavigate} />
            ))}
          </div>
        </div>
      </nav>
    </>
  );
}
