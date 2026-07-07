import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { DocumentDetailCachedLoading } from "@/app/(workspace)/documents/[id]/document-detail-cached-loading";
import DocumentDetailLoading from "@/app/(workspace)/documents/[id]/loading";

test("renders a light document detail loading state", () => {
  render(<DocumentDetailLoading />);

  expect(screen.getByLabelText("Loading document workspace")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Verification Agent" })).toBeInTheDocument();
  expect(screen.getByText("Loading verified checklist findings and citations.")).toBeInTheDocument();
  expect(screen.getByLabelText("Loading checklist verification results")).toBeInTheDocument();
  expect(screen.getByLabelText("Loading document workspace")).toHaveClass("bg-white");
});

test("renders the cached-loading compatibility boundary without browser globals", () => {
  render(
    <DocumentDetailCachedLoading>
      <span>Loading fallback</span>
    </DocumentDetailCachedLoading>
  );

  expect(screen.getByText("Loading fallback")).toBeInTheDocument();
});
