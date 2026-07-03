import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  ProjectHeaderNavigation,
  ProjectViewLayout,
  ProjectViewPanels
} from "@/components/project-detail-view-switcher";

function renderProjectView(initialView: "home" | "matrix" = "home"): void {
  render(
    <>
      <ProjectHeaderNavigation activeView={initialView} projectId="project_123" />
      <ProjectViewLayout
        initialView={initialView}
        main={(
          <ProjectViewPanels
            initialView={initialView}
            home={<section aria-label="Home panel">Home pipelines</section>}
            matrix={<section aria-label="Matrix panel">Matrix table</section>}
          />
        )}
        side={<aside aria-label="Files panel">Project files</aside>}
      />
    </>
  );
}

beforeEach(() => {
  window.history.replaceState(null, "", "/dashboard/projects/project_123");
});

test("switches project Home and Matrix views without a server navigation", () => {
  const pushStateSpy = jest.spyOn(window.history, "pushState");
  renderProjectView();

  expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("region", { name: "Home panel" })).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Files panel" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Matrix" }));

  expect(window.location.pathname).toBe("/dashboard/projects/project_123");
  expect(window.location.search).toBe("?view=matrix");
  expect(pushStateSpy).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Matrix" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("region", { name: "Matrix panel" })).toBeInTheDocument();
  expect(screen.queryByRole("complementary", { name: "Files panel" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Home" }));

  expect(window.location.pathname).toBe("/dashboard/projects/project_123");
  expect(window.location.search).toBe("");
  expect(pushStateSpy).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("region", { name: "Home panel" })).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Files panel" })).toBeInTheDocument();

  pushStateSpy.mockRestore();
});

test("syncs the project view from browser history", () => {
  renderProjectView();

  act(() => {
    window.history.pushState({ projectView: "matrix" }, "", "/dashboard/projects/project_123?view=matrix");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  expect(screen.getByRole("button", { name: "Matrix" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("region", { name: "Matrix panel" })).toBeInTheDocument();
});
