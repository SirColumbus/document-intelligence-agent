import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UploadDocumentsDialog } from "@/components/upload-documents-dialog";
import { MAX_PIPELINE_DESCRIPTION_LENGTH } from "@/lib/constants";
import { toast } from "sonner";

const pushMock = jest.fn();
const refreshMock = jest.fn();
const fetchMock = jest.fn();

type MockUploadFetchResponse = {
  ok: boolean;
  json: () => Promise<{
    data: {
      documentId: string;
      status: "PROCESSING" | "FAILED";
      queued: boolean;
      queueMode: "inngest" | "failed";
      failureReason?: string;
    };
  }>;
};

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

function getRequestBody(callIndex: number): FormData {
  const request = fetchMock.mock.calls[callIndex]?.[1];
  const body = request instanceof Object && "body" in request ? request.body : null;
  expect(body).toBeInstanceOf(FormData);
  return body as FormData;
}

function mockSuccessfulUpload(documentId: string): MockUploadFetchResponse {
  return {
    ok: true,
    json: async () => ({
      data: {
        documentId,
        status: "PROCESSING",
        queued: true,
        queueMode: "inngest"
      }
    })
  };
}

function mockQueueFailedUpload(documentId: string): MockUploadFetchResponse {
  return {
    ok: true,
    json: async () => ({
      data: {
        documentId,
        status: "FAILED",
        queued: false,
        queueMode: "failed",
        failureReason: "Document processing could not be queued. Please try again."
      }
    })
  };
}

function mockUploadApiError(error: string): {
  ok: false;
  status: 409;
  json: () => Promise<{
    error: string;
    code: "CONFLICT";
  }>;
} {
  return {
    ok: false,
    status: 409,
    json: async () => ({
      error,
      code: "CONFLICT"
    })
  };
}

function deferredUploadResponse(): {
  promise: Promise<MockUploadFetchResponse>;
  resolve: (value: MockUploadFetchResponse) => void;
} {
  let resolve: (value: MockUploadFetchResponse) => void = () => undefined;
  const promise = new Promise<MockUploadFetchResponse>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return {
    promise,
    resolve
  };
}

beforeEach(() => {
  pushMock.mockReset();
  refreshMock.mockReset();
  mockToastError.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

test("standalone single upload navigates to document detail", async () => {
  const uploadResult = mockSuccessfulUpload("doc_123");
  let resolveUpload: (value: typeof uploadResult) => void = () => undefined;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => {
    resolveUpload = resolve;
  }));

  render(<UploadDocumentsDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Upload document" }));

  expect(screen.getByLabelText(/^document/i, { selector: "input" })).toBeInTheDocument();
  expect(screen.getByLabelText(/^name/i)).toHaveValue("");
  expect(screen.getByText("Personal library")).toBeInTheDocument();
  expect(screen.queryByRole("menu", { name: "Projects" })).not.toBeInTheDocument();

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
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/documents/upload", expect.objectContaining({ method: "POST" }));
  });

  const formData = getRequestBody(0);
  expect(formData.get("displayName")).toBe("Renewal review");
  expect(formData.get("description")).toBe("Q2 vendor agreement for renewal review");
  expect(formData.get("documentType")).toBe("CONTRACT");
  expect(formData.get("projectId")).toBeNull();
  expect(formData.get("uploadRequestId")).toEqual(expect.any(String));
  expect(formData.get("file")).toBeInstanceOf(File);
  expect(screen.getByRole("status", { name: "Uploading document Renewal review" })).toBeInTheDocument();
  expect(screen.getByText(/Documents are encrypted at rest/)).toBeInTheDocument();

  resolveUpload(uploadResult);
  await waitFor(() => {
    expect(pushMock).toHaveBeenCalledWith("/dashboard/documents/doc_123");
  }, { timeout: 4000 });
  expect(refreshMock).not.toHaveBeenCalled();
});

test("duplicate submit while uploading does not create a second upload request", async () => {
  const uploadResult = mockSuccessfulUpload("doc_123");
  let resolveUpload: (value: typeof uploadResult) => void = () => undefined;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => {
    resolveUpload = resolve;
  }));

  render(<UploadDocumentsDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
  fireEvent.change(screen.getByLabelText(/^document/i, { selector: "input" }), {
    target: {
      files: [new File(["contract"], "contract.pdf", { type: "application/pdf" })]
    }
  });

  const form = document.querySelector("form");
  expect(form).toBeInstanceOf(HTMLFormElement);
  fireEvent.submit(form!);
  fireEvent.submit(form!);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  resolveUpload(uploadResult);
  await waitFor(() => {
    expect(pushMock).toHaveBeenCalledWith("/dashboard/documents/doc_123");
  }, { timeout: 4000 });
});

test("standalone multi-upload creates multiple documents and refreshes the library", async () => {
  fetchMock
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_contract"))
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_invoice"));

  render(<UploadDocumentsDialog allowMultiple />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));

  expect(screen.getByRole("heading", { name: "Upload documents" })).toBeInTheDocument();
  expect(screen.getByText("Personal library")).toBeInTheDocument();
  expect(screen.queryByLabelText(/^name/i)).not.toBeInTheDocument();

  const fileInput = screen.getByLabelText(/^documents/i, { selector: "input" });
  const contractFile = new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" });
  const invoiceFile = new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" });
  fireEvent.change(fileInput, {
    target: {
      files: [contractFile, invoiceFile]
    }
  });

  expect(screen.getByText("2 files selected")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  const firstBody = getRequestBody(0);
  const secondBody = getRequestBody(1);
  expect(firstBody.get("file")).toBe(contractFile);
  expect(firstBody.get("displayName")).toBe("supplier-contract");
  expect(firstBody.get("projectId")).toBeNull();
  expect(firstBody.get("uploadRequestId")).toEqual(expect.any(String));
  expect(secondBody.get("file")).toBe(invoiceFile);
  expect(secondBody.get("displayName")).toBe("vendor-invoice");
  expect(secondBody.get("projectId")).toBeNull();
  expect(secondBody.get("uploadRequestId")).toEqual(expect.any(String));
  expect(secondBody.get("uploadRequestId")).not.toBe(firstBody.get("uploadRequestId"));

  await waitFor(() => {
    expect(refreshMock).toHaveBeenCalledTimes(1);
  }, { timeout: 4000 });
  expect(pushMock).not.toHaveBeenCalled();
});

test("standalone multi-upload starts at most three uploads and reports completed progress", async () => {
  const firstUpload = deferredUploadResponse();
  const secondUpload = deferredUploadResponse();
  const thirdUpload = deferredUploadResponse();
  const fourthUpload = deferredUploadResponse();
  const pendingUploads = [firstUpload, secondUpload, thirdUpload, fourthUpload];
  fetchMock.mockImplementation(() => {
    const nextUpload = pendingUploads.shift();
    if (!nextUpload) {
      return Promise.reject(new Error("Unexpected upload request."));
    }

    return nextUpload.promise;
  });

  render(<UploadDocumentsDialog allowMultiple />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));

  const files = [
    new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" }),
    new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" }),
    new File(["report"], "board-report.pdf", { type: "application/pdf" }),
    new File(["statement"], "bank-statement.pdf", { type: "application/pdf" })
  ];
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  expect(screen.getByRole("status", { name: "Uploading documents, 0 of 4 complete" })).toBeInTheDocument();
  expect(screen.getByText("0 of 4 complete")).toBeInTheDocument();
  expect(screen.getByText("Active: supplier-contract.pdf + 2 more")).toBeInTheDocument();

  firstUpload.resolve(mockSuccessfulUpload("doc_contract"));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
  await waitFor(() => {
    expect(screen.getByRole("status", { name: "Uploading documents, 1 of 4 complete" })).toBeInTheDocument();
  });
  expect(screen.getByText("1 of 4 complete")).toBeInTheDocument();
  expect(screen.getByText("Active: vendor-invoice.pdf + 2 more")).toBeInTheDocument();

  secondUpload.resolve(mockSuccessfulUpload("doc_invoice"));
  thirdUpload.resolve(mockSuccessfulUpload("doc_report"));
  fourthUpload.resolve(mockSuccessfulUpload("doc_statement"));

  await waitFor(() => {
    expect(refreshMock).toHaveBeenCalledTimes(1);
  }, { timeout: 4000 });
  expect(pushMock).not.toHaveBeenCalled();
});

test("standalone multi dialog with one file keeps single-file navigation", async () => {
  fetchMock.mockResolvedValueOnce(mockSuccessfulUpload("doc_single"));

  render(<UploadDocumentsDialog allowMultiple />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" })]
    }
  });
  expect(screen.getByLabelText(/^name/i)).toHaveValue("supplier-contract");

  fireEvent.change(screen.getByLabelText(/^name/i), {
    target: {
      value: "Single contract"
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(pushMock).toHaveBeenCalledWith("/dashboard/documents/doc_single");
  }, { timeout: 4000 });

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(refreshMock).not.toHaveBeenCalled();
  expect(getRequestBody(0).get("displayName")).toBe("Single contract");
  expect(getRequestBody(0).get("uploadRequestId")).toEqual(expect.any(String));
});

test("project multi-upload locks project scope and sends the correct projectId", async () => {
  const projectOptions = [
    {
      id: "project_123",
      name: "Acme diligence"
    }
  ];
  fetchMock
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_contract"))
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_invoice"));

  render(
    <UploadDocumentsDialog
      allowMultiple
      buttonLabel="Add documents"
      dialogTitle="Upload files"
      mode="project"
      projectId="project_123"
      projectName="Acme diligence"
      projectOptions={projectOptions}
    />
  );

  fireEvent.click(screen.getByRole("button", { name: "Add documents" }));

  expect(screen.getByRole("heading", { name: "Upload files" })).toBeInTheDocument();
  expect(screen.queryByLabelText(/^name/i)).not.toBeInTheDocument();
  expect(screen.getByLabelText("Project: Acme diligence")).toBeInTheDocument();
  expect(screen.queryByRole("menu", { name: "Projects" })).not.toBeInTheDocument();

  const fileInput = screen.getByLabelText(/^documents/i, { selector: "input" });
  const contractFile = new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" });
  const invoiceFile = new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" });
  fireEvent.change(fileInput, {
    target: {
      files: [contractFile, invoiceFile]
    }
  });
  fireEvent.change(screen.getByLabelText(/document type/i), {
    target: {
      value: "CONTRACT"
    }
  });
  fireEvent.change(screen.getByLabelText(/description/i), {
    target: {
      value: "Project renewal review"
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  const firstBody = getRequestBody(0);
  expect(firstBody.get("file")).toBe(contractFile);
  expect(firstBody.get("displayName")).toBe("supplier-contract");
  expect(firstBody.get("description")).toBe("Project renewal review");
  expect(firstBody.get("documentType")).toBe("CONTRACT");
  expect(firstBody.get("projectId")).toBe("project_123");
  expect(firstBody.get("uploadRequestId")).toEqual(expect.any(String));

  const secondBody = getRequestBody(1);
  expect(secondBody.get("file")).toBe(invoiceFile);
  expect(secondBody.get("displayName")).toBe("vendor-invoice");
  expect(secondBody.get("projectId")).toBe("project_123");
  expect(secondBody.get("uploadRequestId")).toEqual(expect.any(String));
  expect(secondBody.get("uploadRequestId")).not.toBe(firstBody.get("uploadRequestId"));

  await waitFor(() => {
    expect(refreshMock).toHaveBeenCalledTimes(1);
  }, { timeout: 4000 });
  expect(pushMock).not.toHaveBeenCalled();
});

test("invalid batch file prevents all uploads", () => {
  render(<UploadDocumentsDialog allowMultiple buttonLabel="Upload documents" mode="standalone" />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [
        new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" }),
        new File(["notes"], "notes.txt", { type: "text/plain" })
      ]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockToastError).toHaveBeenCalledWith("Fix the highlighted fields before uploading documents.");
  expect(screen.getByText("notes.txt: Upload a PDF, PNG, JPG, JPEG, TIFF, or DOCX file.")).toBeInTheDocument();
});

test("project mode missing scope prevents upload before calling the API", () => {
  render(<UploadDocumentsDialog allowMultiple mode="project" projectId="" />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" })]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockToastError).toHaveBeenCalledWith("Project scope is required before uploading documents.");
  expect(screen.getByText("Project scope is required before uploading documents.")).toBeInTheDocument();
});

test("partial standalone success refreshes and reports how many succeeded", async () => {
  fetchMock
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_contract"))
    .mockResolvedValueOnce(mockUploadApiError("Upload request does not match the original upload."));

  render(<UploadDocumentsDialog allowMultiple mode="standalone" />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [
        new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" }),
        new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" })
      ]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  await waitFor(() => {
    expect(mockToastError).toHaveBeenCalledWith("Uploaded 1 of 2 files. Upload request does not match the original upload.");
  });
  expect(refreshMock).toHaveBeenCalledTimes(1);
  expect(pushMock).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading", { name: "Upload documents" })).not.toBeInTheDocument();
});

test("partial standalone success reports multiple failed uploads", async () => {
  fetchMock
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_contract"))
    .mockResolvedValueOnce(mockUploadApiError("Upload request does not match the original upload."))
    .mockResolvedValueOnce(mockUploadApiError("Upload request does not match the original upload."));

  render(<UploadDocumentsDialog allowMultiple mode="standalone" />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [
        new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" }),
        new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" }),
        new File(["report"], "board-report.pdf", { type: "application/pdf" })
      ]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(mockToastError).toHaveBeenCalledWith(
      "Uploaded 1 of 3 files. 2 files failed. First error: Upload request does not match the original upload."
    );
  });
  expect(refreshMock).toHaveBeenCalledTimes(1);
  expect(pushMock).not.toHaveBeenCalled();
});

test("partial standalone success also reports queue failures from uploaded files", async () => {
  fetchMock
    .mockResolvedValueOnce(mockQueueFailedUpload("doc_contract"))
    .mockResolvedValueOnce(mockUploadApiError("Upload request does not match the original upload."));

  render(<UploadDocumentsDialog allowMultiple mode="standalone" />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [
        new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" }),
        new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" })
      ]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(mockToastError).toHaveBeenCalledWith("Uploaded 1 of 2 files. Upload request does not match the original upload.");
  });
  expect(mockToastError).toHaveBeenCalledWith(
    "Document uploaded, but processing was not queued. Document processing could not be queued. Please try again."
  );
  expect(refreshMock).toHaveBeenCalledTimes(1);
  expect(pushMock).not.toHaveBeenCalled();
});

test("batch queue failures are visible and still refresh the library", async () => {
  fetchMock
    .mockResolvedValueOnce(mockQueueFailedUpload("doc_contract"))
    .mockResolvedValueOnce(mockQueueFailedUpload("doc_invoice"));

  render(<UploadDocumentsDialog allowMultiple mode="standalone" />);

  fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
  fireEvent.change(screen.getByLabelText(/^documents/i, { selector: "input" }), {
    target: {
      files: [
        new File(["contract"], "supplier-contract.pdf", { type: "application/pdf" }),
        new File(["invoice"], "vendor-invoice.pdf", { type: "application/pdf" })
      ]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(refreshMock).toHaveBeenCalledTimes(1);
  }, { timeout: 4000 });
  expect(mockToastError).toHaveBeenCalledWith(
    "2 documents were uploaded, but processing was not queued. Document processing could not be queued. Please try again."
  );
  expect(pushMock).not.toHaveBeenCalled();
});

test("api failure before any upload keeps the dialog open and reports the error", async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 400,
    json: async () => ({
      error: "Selected project was not found.",
      code: "BAD_REQUEST"
    })
  });

  render(<UploadDocumentsDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
  fireEvent.change(screen.getByLabelText(/^document/i, { selector: "input" }), {
    target: {
      files: [new File(["contract"], "contract.pdf", { type: "application/pdf" })]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(mockToastError).toHaveBeenCalledWith("Selected project was not found.");
  });
  expect(refreshMock).not.toHaveBeenCalled();
  expect(pushMock).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Upload document" })).toBeInTheDocument();
});

test("queue failure is visible but still treats document creation as successful", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        documentId: "doc_failed_queue",
        status: "FAILED",
        queued: false,
        queueMode: "failed",
        failureReason: "Document processing could not be queued. Please try again."
      }
    })
  });

  render(<UploadDocumentsDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
  fireEvent.change(screen.getByLabelText(/^document/i, { selector: "input" }), {
    target: {
      files: [new File(["contract"], "contract.pdf", { type: "application/pdf" })]
    }
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() => {
    expect(pushMock).toHaveBeenCalledWith("/dashboard/documents/doc_failed_queue");
  }, { timeout: 4000 });
  expect(refreshMock).not.toHaveBeenCalled();
  expect(mockToastError).toHaveBeenCalledWith(
    "Document uploaded, but processing was not queued. Document processing could not be queued. Please try again."
  );
  expect(screen.queryByRole("heading", { name: "Upload document" })).not.toBeInTheDocument();
});

test("keeps the dialog open and does not call the server when required fields are invalid", () => {
  render(<UploadDocumentsDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockToastError).toHaveBeenCalledWith("Fix the highlighted fields before uploading the document.");
  expect(screen.getByText("A document file is required.")).toBeInTheDocument();
  expect(screen.getByText("Document name is required.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upload" })).toBeInTheDocument();
});

test("rejects invalid file type and long description before submit", () => {
  render(<UploadDocumentsDialog />);

  fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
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
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByText("Upload a PDF, PNG, JPG, JPEG, TIFF, or DOCX file.")).toBeInTheDocument();
  expect(screen.getByText(`Description must be ${MAX_PIPELINE_DESCRIPTION_LENGTH} characters or fewer.`)).toBeInTheDocument();
});
