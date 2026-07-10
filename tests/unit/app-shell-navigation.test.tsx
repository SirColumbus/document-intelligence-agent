import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { AppShellNavigation } from "@/components/app-shell-navigation";
import { clearRouteIntentPrefetchCache } from "@/components/route-intent-link";

jest.mock("next/link", () => ({
  __esModule: true,
  default: function MockLink(
    props: import("react").AnchorHTMLAttributes<HTMLAnchorElement> & {
      href: string;
      prefetch?: boolean;
    }
  ): JSX.Element {
    const { children, href, prefetch, ...anchorProps } = props;

    return (
      <a href={href} data-prefetch={String(prefetch)} {...anchorProps}>
        {children}
      </a>
    );
  }
}));

let mockPathname: string | null = "/dashboard";
const mockPrefetch = jest.fn();

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    prefetch: mockPrefetch
  })
}));

function renderNavigation(props?: Partial<ComponentProps<typeof AppShellNavigation>>): void {
  render(<AppShellNavigation fallbackActive="home" {...props} />);
}

function getLink(label: string): HTMLElement {
  return screen.getByRole("link", { name: new RegExp(label) });
}

beforeEach(() => {
  mockPathname = "/dashboard";
  mockPrefetch.mockClear();
  clearRouteIntentPrefetchCache();
  jest.useRealTimers();
});

test("renders the left navigation in the workspace order", () => {
  renderNavigation();

  const labels = screen.getAllByRole("link").map((link) => link.textContent);

  expect(labels).toEqual(["Projects", "Documents"]);
  expect(getLink("Projects")).toHaveAttribute("href", "/dashboard/projects");
  expect(getLink("Documents")).toHaveAttribute("href", "/dashboard/documents");
  expect(screen.queryByRole("button", { name: /Dashboard/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /MATRIX/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Runs/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Settings/ })).not.toBeInTheDocument();
});

test("allows the framework to viewport-prefetch primary workspace routes", () => {
  renderNavigation();

  for (const label of ["Projects", "Documents"]) {
    expect(getLink(label)).toHaveAttribute("data-prefetch", "undefined");
  }
});

test("prefetches side navigation routes on user intent", () => {
  renderNavigation();

  fireEvent.pointerEnter(getLink("Documents"));
  fireEvent.focus(getLink("Documents"));

  expect(mockPrefetch).toHaveBeenCalledTimes(1);
  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/documents");
});

test("warms primary workspace routes after the authenticated shell mounts", () => {
  jest.useFakeTimers();
  renderNavigation({ enableWarmup: true });

  act(() => {
    jest.runOnlyPendingTimers();
  });

  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/projects");
  expect(mockPrefetch).toHaveBeenCalledWith("/dashboard/documents");
});

test.each([
  ["/dashboard/projects", "Projects"],
  ["/dashboard/documents", "Documents"],
  ["/dashboard/documents/document_123", "Documents"],
  ["/dashboard/pipelines", "Documents"],
  ["/dashboard/pipelines/document_123", "Documents"],
])("marks %s as active on the matching left navigation item", (pathname, label) => {
  mockPathname = pathname;
  renderNavigation();

  expect(getLink(label)).toHaveAttribute("aria-current", "page");
});

test("optimistically marks the clicked side navigation item active", () => {
  mockPathname = "/dashboard/projects";
  renderNavigation();

  expect(getLink("Projects")).toHaveAttribute("aria-current", "page");

  fireEvent.click(getLink("Documents"), { button: 0 });

  expect(getLink("Documents")).toHaveAttribute("aria-current", "page");
  expect(getLink("Projects")).not.toHaveAttribute("aria-current");
});

test("does not optimistically mark modified clicks as in-app navigation", () => {
  mockPathname = "/dashboard/projects";
  renderNavigation();

  fireEvent.click(getLink("Documents"), { button: 0, metaKey: true });

  expect(getLink("Projects")).toHaveAttribute("aria-current", "page");
  expect(getLink("Documents")).not.toHaveAttribute("aria-current");
});
