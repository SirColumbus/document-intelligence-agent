import { createClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/api-error";
import { requireSupabaseStorageConfig } from "@/lib/env";
import {
  FILE_DOWNLOAD_FAILURE_REASON,
  FILE_UPLOAD_FAILURE_REASON,
  clearPrivateBucketAssertionCacheForTests,
  downloadPrivateFile,
  storePrivateFile
} from "@/lib/services/storage-service";

jest.mock("@supabase/supabase-js", () => ({
  createClient: jest.fn()
}));

jest.mock("@/lib/env", () => ({
  requireSupabaseStorageConfig: jest.fn()
}));

type BucketResult = {
  data: { public: boolean } | null;
  error: Error | null;
};

type UploadResult = {
  error: Error | null;
};

type DownloadResult = {
  data: { arrayBuffer: () => Promise<ArrayBuffer> } | null;
  error: Error | null;
};

const createClientMock = createClient as jest.MockedFunction<typeof createClient>;
const requireSupabaseStorageConfigMock = requireSupabaseStorageConfig as jest.MockedFunction<typeof requireSupabaseStorageConfig>;

const getBucketMock = jest.fn<Promise<BucketResult>, [string]>();
const uploadMock = jest.fn<Promise<UploadResult>, [string, File, { contentType: string; upsert: false }]>();
const downloadMock = jest.fn<Promise<DownloadResult>, [string]>();
const getPublicUrlMock = jest.fn();
const createSignedUrlMock = jest.fn();
const fromMock = jest.fn((bucket: string) => ({
  upload: uploadMock,
  download: downloadMock,
  getPublicUrl: getPublicUrlMock,
  createSignedUrl: createSignedUrlMock,
  bucket
}));

beforeEach(() => {
  jest.clearAllMocks();
  clearPrivateBucketAssertionCacheForTests();
  requireSupabaseStorageConfigMock.mockReturnValue({
    url: "https://example.supabase.co",
    serviceRoleKey: "service-role",
    bucket: "documents"
  });
  createClientMock.mockReturnValue({
    storage: {
      getBucket: getBucketMock,
      from: fromMock
    }
  } as unknown as ReturnType<typeof createClient>);
  getBucketMock.mockResolvedValue({ data: { public: false }, error: null });
  uploadMock.mockResolvedValue({ error: null });
  downloadMock.mockResolvedValue({
    data: {
      arrayBuffer: async () => {
        const bytes = Buffer.from("stored text");
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      }
    },
    error: null
  });
});

describe("storePrivateFile", () => {
  it("uploads to the private user/document/file path without creating public or signed URLs", async () => {
    const file = new File(["contract"], "contract.pdf", { type: "application/pdf" });

    await expect(
      storePrivateFile({
        userId: "user_123",
        documentId: "doc_456",
        fileName: "contract.pdf",
        file
      })
    ).resolves.toBe("user_123/doc_456/contract.pdf");

    expect(getBucketMock).toHaveBeenCalledWith("documents");
    expect(fromMock).toHaveBeenCalledWith("documents");
    expect(uploadMock).toHaveBeenCalledWith("user_123/doc_456/contract.pdf", file, {
      contentType: "application/pdf",
      upsert: false
    });
    expect(getPublicUrlMock).not.toHaveBeenCalled();
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("rejects public buckets before upload", async () => {
    getBucketMock.mockResolvedValue({ data: { public: true }, error: null });

    await expect(
      storePrivateFile({
        userId: "user_123",
        documentId: "doc_456",
        fileName: "contract.pdf",
        file: new File(["contract"], "contract.pdf", { type: "application/pdf" })
      })
    ).rejects.toMatchObject({
      message: FILE_UPLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    } satisfies Partial<AppError>);

    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("returns a clean failure when bucket metadata is unavailable", async () => {
    getBucketMock.mockResolvedValue({ data: null, error: null });

    await expect(
      storePrivateFile({
        userId: "user_123",
        documentId: "doc_456",
        fileName: "contract.pdf",
        file: new File(["contract"], "contract.pdf", { type: "application/pdf" })
      })
    ).rejects.toMatchObject({
      message: FILE_UPLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    } satisfies Partial<AppError>);

    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("returns a clean failure when storage upload fails", async () => {
    uploadMock.mockResolvedValue({ error: new Error("provider path leaked") });

    await expect(
      storePrivateFile({
        userId: "user_123",
        documentId: "doc_456",
        fileName: "contract.pdf",
        file: new File(["contract"], "contract.pdf", { type: "application/pdf" })
      })
    ).rejects.toMatchObject({
      message: FILE_UPLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    } satisfies Partial<AppError>);
  });

  it("returns a clean failure when the storage provider throws during upload", async () => {
    uploadMock.mockRejectedValue(new Error("provider path leaked"));

    await expect(
      storePrivateFile({
        userId: "user_123",
        documentId: "doc_456",
        fileName: "contract.pdf",
        file: new File(["contract"], "contract.pdf", { type: "application/pdf" })
      })
    ).rejects.toMatchObject({
      message: FILE_UPLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    } satisfies Partial<AppError>);
  });

  it("downloads private files without creating public or signed URLs", async () => {
    await expect(downloadPrivateFile("user_123/doc_456/contract.pdf")).resolves.toEqual(Buffer.from("stored text"));

    expect(getBucketMock).toHaveBeenCalledWith("documents");
    expect(fromMock).toHaveBeenCalledWith("documents");
    expect(downloadMock).toHaveBeenCalledWith("user_123/doc_456/contract.pdf");
    expect(getPublicUrlMock).not.toHaveBeenCalled();
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("returns a clean failure when storage download fails", async () => {
    downloadMock.mockResolvedValue({ data: null, error: new Error("provider path leaked") });

    await expect(downloadPrivateFile("user_123/doc_456/contract.pdf")).rejects.toMatchObject({
      message: FILE_DOWNLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    } satisfies Partial<AppError>);
  });

  it("returns a clean failure when the storage provider throws during download", async () => {
    downloadMock.mockRejectedValue(new Error("provider path leaked"));

    await expect(downloadPrivateFile("user_123/doc_456/contract.pdf")).rejects.toMatchObject({
      message: FILE_DOWNLOAD_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    } satisfies Partial<AppError>);
  });
});
