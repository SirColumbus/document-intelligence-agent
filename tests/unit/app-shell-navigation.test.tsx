import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { AppShellNavigation } from "@/components/app-shell-navigation";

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

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname
}));

function renderNavigation(): void {
  render(<AppShellNavigation fallbackActive="home" />);
}

function getLink(label: string): HTMLElement {
  return screen.getByRole("link", { name: new RegExp(label) });
}

function getButton(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(label) });
}

beforeEach(() => {
  mockPathname = "/dashboard";
});

test("renders the left navigation in the workspace order", () => {
  renderNavigation();

  const labels = [
    getButton("Dashboard").textContent,
    ...screen.getAllByRole("link").map((link) => link.textContent)
  ];

  expect(labels).toEqual(["Dashboard", "Projects", "Documents", "MATRIX", "Runs", "Settings"]);
  expect(getButton("Dashboard")).toBeDisabled();
  expect(getLink("Projects")).toHaveAttribute("href", "/dashboard/projects");
  expect(getLink("Documents")).toHaveAttribute("href", "/dashboard/documents");
  expect(getLink("MATRIX")).toHaveAttribute("href", "/matrix");
  expect(getLink("Runs")).toHaveAttribute("href", "/dashboard/runs");
  expect(getLink("Settings")).toHaveAttribute("href", "/settings");
});

test("does not prefetch dynamic workspace routes from the side navigation", () => {
  renderNavigation();

  for (const label of ["Projects", "Documents", "MATRIX", "Runs", "Settings"]) {
    expect(getLink(label)).toHaveAttribute("data-prefetch", "false");
  }
});

test.each([
  ["/dashboard/projects", "Projects"],
  ["/dashboard/documents", "Documents"],
  ["/dashboard/documents/document_123", "Documents"],
  ["/dashboard/pipelines", "Documents"],
  ["/dashboard/pipelines/document_123", "Documents"],
  ["/matrix", "MATRIX"],
  ["/dashboard/runs", "Runs"],
  ["/settings", "Settings"]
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
