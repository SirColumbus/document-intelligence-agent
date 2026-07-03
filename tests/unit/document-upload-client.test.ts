import { uploadDocument, uploadDocumentsConcurrently, uploadPipelineDocument } from "@/lib/client/document-upload";
import type { ConcurrentUploadProgress, UploadDocumentInput } from "@/lib/client/document-upload";

const fetchMock = jest.fn();

function mockSuccessfulUpload(documentId: string): {
  ok: boolean;
  json: () => Promise<{
    data: {
      documentId: string;
      status: "PENDING";
      queued: true;
      queueMode: "inngest" | "outbox";
    };
  }>;
} {
  return {
    ok: true,
    json: async () => ({
      data: {
        documentId,
        status: "PENDING",
        queued: true,
        queueMode: "inngest"
      }
    })
  };
}

function createUploadInput(fileName: string): UploadDocumentInput {
  return {
    file: new File([fileName], fileName, { type: "application/pdf" }),
    displayName: fileName.replace(".pdf", ""),
    description: "Customer agreement",
    documentType: "AUTO",
    projectId: "project_123"
  };
}

function mockUploadError(input: {
  status: number;
  error: string;
  code: string;
}): {
  ok: boolean;
  status: number;
  json: () => Promise<{
    error: string;
    code: string;
  }>;
} {
  return {
    ok: false,
    status: input.status,
    json: async () => ({
      error: input.error,
      code: input.code
    })
  };
}

function deferredUploadResponse(): {
  promise: Promise<ReturnType<typeof mockSuccessfulUpload>>;
  resolve: (value: ReturnType<typeof mockSuccessfulUpload>) => void;
} {
  let resolve: (value: ReturnType<typeof mockSuccessfulUpload>) => void = () => undefined;
  const promise = new Promise<ReturnType<typeof mockSuccessfulUpload>>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return {
    promise,
    resolve
  };
}

function deferredUploadFailure(): {
  promise: Promise<ReturnType<typeof mockSuccessfulUpload>>;
  reject: (error: Error) => void;
} {
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<ReturnType<typeof mockSuccessfulUpload>>((_, promiseReject) => {
    reject = promiseReject;
  });

  return {
    promise,
    reject
  };
}

async function flushUploadWork(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

test("accepts outbox-queued upload responses", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        documentId: "doc_123",
        status: "PENDING",
        queued: true,
        queueMode: "outbox"
      }
    })
  });

  await expect(
    uploadDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      displayName: "contract",
      description: "Customer agreement",
      documentType: "AUTO",
      projectId: "project_123"
    })
  ).resolves.toMatchObject({
    documentId: "doc_123",
    queued: true,
    queueMode: "outbox"
  });
});

test("sends document-named upload fields", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: {
        documentId: "doc_123",
        status: "PENDING",
        queued: true,
        queueMode: "inngest"
      }
    })
  });

  await expect(
    uploadDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      displayName: "contract",
      description: "Customer agreement",
      documentType: "AUTO",
      projectId: "project_123"
    })
  ).resolves.toMatchObject({
    documentId: "doc_123",
    queued: true
  });

  const request = fetchMock.mock.calls[0]?.[1];
  const body = request instanceof Object && "body" in request ? request.body : null;
  expect(body).toBeInstanceOf(FormData);
  expect((body as FormData).get("displayName")).toBe("contract");
  expect((body as FormData).get("description")).toBe("Customer agreement");
  expect((body as FormData).get("pipelineName")).toBeNull();
  expect((body as FormData).get("pipelineDescription")).toBeNull();
});

test("sends the upload request id when provided", async () => {
  fetchMock.mockResolvedValue(mockSuccessfulUpload("doc_123"));

  await uploadDocument({
    file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
    displayName: "contract",
    description: "Customer agreement",
    documentType: "AUTO",
    projectId: "project_123",
    uploadRequestId: "upload_req_123"
  });

  const request = fetchMock.mock.calls[0]?.[1];
  const body = request instanceof Object && "body" in request ? request.body : null;
  expect(body).toBeInstanceOf(FormData);
  expect((body as FormData).get("uploadRequestId")).toBe("upload_req_123");
});

test("does not retry upload failures without an idempotency key", async () => {
  fetchMock.mockResolvedValue(mockUploadError({
    status: 500,
    error: "Something went wrong. Please try again.",
    code: "INTERNAL_ERROR"
  }));

  await expect(
    uploadDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      displayName: "contract",
      description: "Customer agreement",
      documentType: "AUTO",
      projectId: "project_123",
      retryDelaysMs: [0]
    })
  ).rejects.toThrow("Something went wrong. Please try again.");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("retries transient upload failures with the same idempotency key", async () => {
  fetchMock
    .mockResolvedValueOnce(mockUploadError({
      status: 500,
      error: "Something went wrong. Please try again.",
      code: "INTERNAL_ERROR"
    }))
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_123"));

  await expect(
    uploadDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      displayName: "contract",
      description: "Customer agreement",
      documentType: "AUTO",
      projectId: "project_123",
      uploadRequestId: "upload_req_123",
      retryDelaysMs: [0]
    })
  ).resolves.toMatchObject({
    documentId: "doc_123",
    queued: true
  });

  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const call of fetchMock.mock.calls) {
    const request = call[1];
    const body = request instanceof Object && "body" in request ? request.body : null;
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get("uploadRequestId")).toBe("upload_req_123");
  }
});

test("retries an in-progress idempotent upload conflict", async () => {
  fetchMock
    .mockResolvedValueOnce(mockUploadError({
      status: 409,
      error: "Upload is already in progress. Please wait.",
      code: "CONFLICT"
    }))
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_123"));

  await expect(
    uploadDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      displayName: "contract",
      description: "Customer agreement",
      documentType: "AUTO",
      projectId: "project_123",
      uploadRequestId: "upload_req_123",
      retryDelaysMs: [0]
    })
  ).resolves.toMatchObject({
    documentId: "doc_123"
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("uploads multiple documents with bounded concurrency", async () => {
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

  const progress: ConcurrentUploadProgress[] = [];
  const uploads = [
    createUploadInput("contract.pdf"),
    createUploadInput("invoice.pdf"),
    createUploadInput("report.pdf"),
    createUploadInput("statement.pdf")
  ];

  const uploadPromise = uploadDocumentsConcurrently({
    uploads,
    onProgress: (nextProgress) => {
      progress.push(nextProgress);
    }
  });

  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(progress.at(-1)).toMatchObject({
    completed: 0,
    total: 4,
    activeFileNames: ["contract.pdf", "invoice.pdf", "report.pdf"]
  });

  firstUpload.resolve(mockSuccessfulUpload("doc_contract"));
  await flushUploadWork();

  expect(fetchMock).toHaveBeenCalledTimes(4);
  const fourthRequest = fetchMock.mock.calls[3]?.[1];
  const fourthBody = fourthRequest instanceof Object && "body" in fourthRequest ? fourthRequest.body : null;
  expect(fourthBody).toBeInstanceOf(FormData);
  expect((fourthBody as FormData).get("file")).toBe(uploads[3]?.file);
  expect(progress.at(-1)).toMatchObject({
    completed: 1,
    total: 4,
    activeFileNames: ["invoice.pdf", "report.pdf", "statement.pdf"]
  });

  secondUpload.resolve(mockSuccessfulUpload("doc_invoice"));
  thirdUpload.resolve(mockSuccessfulUpload("doc_report"));
  fourthUpload.resolve(mockSuccessfulUpload("doc_statement"));
  const result = await uploadPromise;

  expect(result.failures).toEqual([]);
  expect(result.uploadResults.map((uploadResult) => uploadResult.documentId)).toEqual([
    "doc_contract",
    "doc_invoice",
    "doc_report",
    "doc_statement"
  ]);
});

test("continues concurrent uploads and reports partial failures", async () => {
  fetchMock
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_contract"))
    .mockRejectedValueOnce(new Error("Network connection failed."))
    .mockResolvedValueOnce(mockSuccessfulUpload("doc_report"));

  const result = await uploadDocumentsConcurrently({
    uploads: [
      createUploadInput("contract.pdf"),
      createUploadInput("invoice.pdf"),
      createUploadInput("report.pdf")
    ],
    concurrency: 2
  });

  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(result.uploadResults.map((uploadResult) => uploadResult.documentId)).toEqual(["doc_contract", "doc_report"]);
  expect(result.failures).toHaveLength(1);
  expect(result.failures[0]?.file.name).toBe("invoice.pdf");
  expect(result.failures[0]?.error.message).toBe("Network connection failed.");
});

test("returns concurrent failures in selected file order", async () => {
  const firstFailure = deferredUploadFailure();
  const secondFailure = deferredUploadFailure();
  fetchMock
    .mockReturnValueOnce(firstFailure.promise)
    .mockReturnValueOnce(secondFailure.promise);

  const resultPromise = uploadDocumentsConcurrently({
    uploads: [
      createUploadInput("contract.pdf"),
      createUploadInput("invoice.pdf")
    ],
    concurrency: 2
  });

  secondFailure.reject(new Error("Second upload failed."));
  firstFailure.reject(new Error("First upload failed."));
  const result = await resultPromise;

  expect(result.uploadResults).toEqual([]);
  expect(result.failures.map((failure) => failure.file.name)).toEqual(["contract.pdf", "invoice.pdf"]);
  expect(result.failures.map((failure) => failure.error.message)).toEqual([
    "First upload failed.",
    "Second upload failed."
  ]);
});

test("throws the API error returned by document upload", async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    json: async () => ({
      error: "Selected project was not found.",
      code: "BAD_REQUEST"
    })
  });

  await expect(
    uploadPipelineDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      pipelineName: "contract",
      pipelineDescription: "",
      documentType: "AUTO",
      projectId: "project_123"
    })
  ).rejects.toThrow("Selected project was not found.");
});

test("uses a controlled upload error when the response is not JSON", async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    json: async () => {
      throw new Error("Unexpected token < in JSON");
    }
  });

  await expect(
    uploadPipelineDocument({
      file: new File(["contract"], "contract.pdf", { type: "application/pdf" }),
      pipelineName: "contract",
      pipelineDescription: "",
      documentType: "AUTO",
      projectId: ""
    })
  ).rejects.toThrow("Document upload failed.");
});
