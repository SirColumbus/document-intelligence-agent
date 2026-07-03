import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { CreateProjectDialog } from "@/components/create-project-dialog";

const refreshMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock
  })
}));

jest.mock("sonner", () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn()
  }
}));

beforeEach(() => {
  refreshMock.mockReset();
});

test("renders project creation copy from the reference dialog", () => {
  render(<CreateProjectDialog showButtonIcon={false} />);

  fireEvent.click(screen.getByRole("button", { name: "New project" }));

  const title = screen.getByRole("heading", { name: "Create a project" });
  expect(title.previousElementSibling).toBeNull();
  expect(screen.getByText("How to use projects")).toBeInTheDocument();
  const infoText = screen.getByText(/Projects help organize your uploaded documents and matrix work/);
  expect(infoText.closest("div")?.querySelectorAll("p")).toHaveLength(1);
  expect(infoText.closest("div")?.parentElement).toHaveClass("bg-[#FCFCFB]");
  expect(screen.getByLabelText("What are you working on?")).toHaveAttribute("placeholder", "Name your project");
  expect(screen.getByLabelText("What are you trying to achieve?")).toHaveAttribute("placeholder", "Describe your project, goals, subject, etc...");
  expect(screen.getByRole("button", { name: "Create project" })).toBeInTheDocument();
});
