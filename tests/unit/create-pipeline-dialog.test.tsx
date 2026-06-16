import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CreatePipelineDialog } from "@/components/create-pipeline-dialog";
import { MAX_PIPELINE_DESCRIPTION_LENGTH } from "@/lib/constants";
import { toast } from "sonner";

const pushMock = jest.fn();
const refreshMock = jest.fn();
const fetchMock = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock
  })
}));

jest.mock("sonner", () => ({
  toast: {
    error: jest.fn()
  }
}));

const mockToastError = toast.error as jest.MockedFunction<typeof toast.error>;

beforeEach(() => {
  pushMock.mockReset();
  refreshMock.mockReset();
  mockToastError.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

test("creates upload payload from the requested pipeline fields", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        documentId: "doc_123",
        status: "PENDING"
      }
    })
  });

  render(<CreatePipelineDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Create pipeline" }));

  expect(screen.getByLabelText(/^document/i, { selector: "input" })).toBeInTheDocument();
  expect(screen.getByLabelText(/^name/i)).toHaveValue("");
  expect(screen.getByLabelText(/document type/i)).toHaveValue("AUTO");
  expect(screen.getByLabelText(/description/i)).toBeInTheDocument();
  expect(screen.queryByText("Tags")).not.toBeInTheDocument();

  const fileInput = screen.getByLabelText(/^document/i, { selector: "input" });
  fireEvent.change(fileInput, {
    target: {
      files: [new File(["contract"], "Q2 vendor agreement.pdf", { type: "application/pdf" })]
    }
  });
  expect(screen.getByLabelText(/^name/i)).toHaveValue("Q2 vendor agreement");

  fireEvent.change(screen.getByLabelText(/^name/i), {
    target: {
      value: "Renewal review"
    }
  });
  fireEvent.change(fileInput, {
    target: {
      files: [new File(["invoice"], "replacement-invoice.pdf", { type: "application/pdf" })]
    }
  });
  expect(screen.getByLabelText(/^name/i)).toHaveValue("replacement-invoice");

  fireEvent.change(screen.getByLabelText(/document type/i), {
    target: {
      value: "CONTRACT"
    }
  });
  fireEvent.change(screen.getByLabelText(/description/i), {
    target: {
      value: "Q2 vendor agreement for renewal review"
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/upload", expect.objectContaining({ method: "POST" }));
  });

  const request = fetchMock.mock.calls[0]?.[1];
  const body = request instanceof Object && "body" in request ? request.body : null;
  expect(body).toBeInstanceOf(FormData);

  const formData = body as FormData;
  expect(formData.get("pipelineName")).toBe("replacement-invoice");
  expect(formData.get("pipelineDescription")).toBe("Q2 vendor agreement for renewal review");
  expect(formData.get("documentType")).toBe("CONTRACT");
  expect(formData.getAll("tags")).toEqual([]);
  expect(formData.get("file")).toBeInstanceOf(File);
  expect(pushMock).toHaveBeenCalledWith("/documents/doc_123");
  expect(refreshMock).toHaveBeenCalled();
});

test("keeps the dialog open and does not call the server when required fields are invalid", () => {
  render(<CreatePipelineDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Create pipeline" }));
  fireEvent.click(screen.getByRole("button", { name: "Create" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockToastError).toHaveBeenCalledWith("Fix the highlighted fields before creating the pipeline.");
  expect(screen.getByText("A document file is required.")).toBeInTheDocument();
  expect(screen.getByText("Name is required.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
});

test("rejects invalid file type and long description before submit", () => {
  render(<CreatePipelineDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Create pipeline" }));
  fireEvent.change(screen.getByLabelText(/^document/i, { selector: "input" }), {
    target: {
      files: [new File(["notes"], "notes.txt", { type: "text/plain" })]
    }
  });
  fireEvent.change(screen.getByLabelText(/description/i), {
    target: {
      value: "x".repeat(MAX_PIPELINE_DESCRIPTION_LENGTH + 1)
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByText("Upload a PDF, PNG, JPG, JPEG, TIFF, or DOCX file.")).toBeInTheDocument();
  expect(screen.getByText(`Description must be ${MAX_PIPELINE_DESCRIPTION_LENGTH} characters or fewer.`)).toBeInTheDocument();
});
