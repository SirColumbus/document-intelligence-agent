import { revalidatePath } from "next/cache";
import { logServerError } from "@/lib/server/logger";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";

jest.mock("next/cache", () => ({
  revalidatePath: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

const revalidatePathMock = revalidatePath as jest.MockedFunction<typeof revalidatePath>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;

beforeEach(() => {
  revalidatePathMock.mockReset();
  logServerErrorMock.mockReset();
});

test("revalidates workspace and document views", () => {
  revalidateWorkspaceViews("doc_123");

  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard/documents", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard/pipelines", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard/projects", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/library", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard/documents/doc_123", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard/pipelines/doc_123", "page");
  expect(revalidatePathMock).toHaveBeenCalledWith("/documents/doc_123", "page");
  expect(logServerErrorMock).not.toHaveBeenCalled();
});

test("logs and continues when cache revalidation is unavailable", () => {
  const revalidationError = new Error("static generation store missing");
  revalidatePathMock.mockImplementation((path: string) => {
    if (path === "/dashboard") {
      throw revalidationError;
    }
  });

  expect(() => {
    revalidateWorkspaceViews();
  }).not.toThrow();

  expect(revalidatePathMock).toHaveBeenCalledWith("/dashboard/projects", "page");
  expect(logServerErrorMock).toHaveBeenCalledWith("Workspace cache revalidation failed.", revalidationError, {
    path: "/dashboard"
  });
});
