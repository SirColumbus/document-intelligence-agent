"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { prefetchProjectMatrixData } from "@/lib/client/project-matrix-cache";

export type ProjectDetailView = "home" | "matrix";

type ProjectHeaderNavigationProps = {
  activeView: ProjectDetailView;
  projectId: string;
};

type ProjectViewPanelsProps = {
  home: ReactNode;
  initialView: ProjectDetailView;
  matrix: ReactNode;
};

type ProjectViewLayoutProps = {
  initialView: ProjectDetailView;
  main: ReactNode;
  side: ReactNode;
};

const PROJECT_VIEW_CHANGE_EVENT = "dia-project-view-change";

function readViewFromLocation(): ProjectDetailView {
  if (typeof window === "undefined") {
    return "home";
  }

  return new URLSearchParams(window.location.search).get("view") === "matrix" ? "matrix" : "home";
}

function isProjectDetailView(value: unknown): value is ProjectDetailView {
  return value === "home" || value === "matrix";
}

function isProjectViewChangeEvent(event: Event): event is CustomEvent<{ view: ProjectDetailView }> {
  return event instanceof CustomEvent && isProjectDetailView(event.detail?.view);
}

function updateProjectViewUrl(projectId: string, view: ProjectDetailView): void {
  const url = new URL(window.location.href);
  url.pathname = `/dashboard/projects/${projectId}`;

  if (view === "matrix") {
    url.searchParams.set("view", "matrix");
  } else {
    url.searchParams.delete("view");
  }

  window.history.pushState({ projectView: view }, "", url);
}

function emitProjectViewChange(view: ProjectDetailView): void {
  window.dispatchEvent(new CustomEvent(PROJECT_VIEW_CHANGE_EVENT, { detail: { view } }));
}

function useProjectDetailView(initialView: ProjectDetailView): ProjectDetailView {
  const [activeView, setActiveView] = useState(initialView);

  useEffect(() => {
    function syncFromHistory(): void {
      setActiveView(readViewFromLocation());
    }

    function syncFromProjectViewEvent(event: Event): void {
      if (isProjectViewChangeEvent(event)) {
        setActiveView(event.detail.view);
      }
    }

    window.addEventListener("popstate", syncFromHistory);
    window.addEventListener(PROJECT_VIEW_CHANGE_EVENT, syncFromProjectViewEvent);
    return () => {
      window.removeEventListener("popstate", syncFromHistory);
      window.removeEventListener(PROJECT_VIEW_CHANGE_EVENT, syncFromProjectViewEvent);
    };
  }, []);

  return activeView;
}

export function ProjectHeaderNavigation({ activeView: initialView, projectId }: ProjectHeaderNavigationProps): JSX.Element {
  const activeView = useProjectDetailView(initialView);
  const items = [
    {
      label: "Home",
      value: "home"
    },
    {
      label: "Matrix",
      value: "matrix"
    }
  ] as const;

  function selectView(view: ProjectDetailView): void {
    if (view === activeView) {
      return;
    }

    if (view === "matrix") {
      prefetchProjectMatrixData(projectId);
    }

    updateProjectViewUrl(projectId, view);
    emitProjectViewChange(view);
  }

  function warmView(view: ProjectDetailView): void {
    if (view === "matrix") {
      prefetchProjectMatrixData(projectId);
    }
  }

  return (
    <nav className="mb-3 flex flex-wrap items-center gap-3 text-sm leading-5" aria-label="Project navigation">
      {items.map((item) => {
        const current = activeView === item.value;

        return (
          <button
            key={item.value}
            type="button"
            aria-current={current ? "page" : undefined}
            onFocus={() => warmView(item.value)}
            onClick={() => selectView(item.value)}
            onPointerDown={() => warmView(item.value)}
            onPointerEnter={() => warmView(item.value)}
            className={`font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777] ${
              current ? "text-[#171717]" : "text-[#8a8a8a] hover:text-[#4c4c49]"
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}

export function ProjectViewPanels({ home, initialView, matrix }: ProjectViewPanelsProps): JSX.Element {
  const activeView = useProjectDetailView(initialView);
  const [mountedViews, setMountedViews] = useState<ProjectDetailView[]>([initialView]);

  useEffect(() => {
    function rememberView(view: ProjectDetailView): void {
      setMountedViews((current) => current.includes(view) ? current : [...current, view]);
    }

    function rememberProjectViewEvent(event: Event): void {
      if (isProjectViewChangeEvent(event)) {
        rememberView(event.detail.view);
      }
    }

    function rememberHistoryView(): void {
      rememberView(readViewFromLocation());
    }

    window.addEventListener("popstate", rememberHistoryView);
    window.addEventListener(PROJECT_VIEW_CHANGE_EVENT, rememberProjectViewEvent);
    return () => {
      window.removeEventListener("popstate", rememberHistoryView);
      window.removeEventListener(PROJECT_VIEW_CHANGE_EVENT, rememberProjectViewEvent);
    };
  }, []);

  return (
    <>
      {mountedViews.includes("home") ? (
        <div hidden={activeView !== "home"}>
          {home}
        </div>
      ) : null}
      {mountedViews.includes("matrix") ? (
        <div hidden={activeView !== "matrix"}>
          {matrix}
        </div>
      ) : null}
    </>
  );
}

export function ProjectViewLayout({ initialView, main, side }: ProjectViewLayoutProps): JSX.Element {
  const activeView = useProjectDetailView(initialView);

  return (
    <div
      className={`grid flex-1 justify-center gap-12 ${
        activeView === "matrix"
          ? "lg:grid-cols-[minmax(0,1170px)]"
          : "lg:grid-cols-[minmax(0,710px)_minmax(320px,442px)] xl:grid-cols-[minmax(0,710px)_442px]"
      }`}
    >
      {main}
      {activeView === "matrix" ? null : side}
    </div>
  );
}
