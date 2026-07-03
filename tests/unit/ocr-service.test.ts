import mammoth from "mammoth";
import pdfParse from "pdf-parse";
import { getOptionalTextractConfig } from "@/lib/env";
import { extractRawText, OCR_FAILURE_REASON } from "@/lib/services/ocr-service";
import { downloadPrivateFile } from "@/lib/services/storage-service";

const mockTextractSend = jest.fn();
const mockTesseractRecognize = jest.fn();

jest.mock("@/lib/services/storage-service", () => ({
  downloadPrivateFile: jest.fn()
}));

jest.mock("@/lib/env", () => ({
  getOptionalTextractConfig: jest.fn()
}));

jest.mock("mammoth", () => ({
  __esModule: true,
  default: {
    extractRawText: jest.fn()
  }
}));

jest.mock("pdf-parse", () => ({
  __esModule: true,
  default: jest.fn()
}));

jest.mock("@aws-sdk/client-textract", () => ({
  DetectDocumentTextCommand: jest.fn().mockImplementation((input: unknown) => input),
  TextractClient: jest.fn().mockImplementation(() => ({
    send: mockTextractSend
  }))
}));

jest.mock("tesseract.js", () => ({
  recognize: mockTesseractRecognize
}));

const downloadPrivateFileMock = downloadPrivateFile as jest.MockedFunction<typeof downloadPrivateFile>;
const getOptionalTextractConfigMock = getOptionalTextractConfig as jest.MockedFunction<typeof getOptionalTextractConfig>;
const mammothExtractRawTextMock = mammoth.extractRawText as jest.MockedFunction<typeof mammoth.extractRawText>;
const pdfParseMock = pdfParse as jest.MockedFunction<typeof pdfParse>;

beforeEach(() => {
  downloadPrivateFileMock.mockReset();
  getOptionalTextractConfigMock.mockReset();
  mammothExtractRawTextMock.mockReset();
  pdfParseMock.mockReset();
  mockTextractSend.mockReset();
  mockTesseractRecognize.mockReset();
  downloadPrivateFileMock.mockResolvedValue(Buffer.from("document bytes"));
  getOptionalTextractConfigMock.mockReturnValue({
    region: "us-east-1",
    accessKeyId: "aws-key",
    secretAccessKey: "aws-secret"
  });
});

describe("extractRawText", () => {
  it("extracts DOCX text with mammoth from private storage bytes", async () => {
    mammothExtractRawTextMock.mockResolvedValue({
      value: "Contract text",
      messages: []
    });

    await expect(
      extractRawText({
        storagePath: "user_123/doc_123/contract.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      })
    ).resolves.toEqual({
      rawText: "Contract text",
      pageCount: null,
      ocrProvider: "MAMMOTH",
      confidence: 0.95
    });
    expect(downloadPrivateFileMock).toHaveBeenCalledWith("user_123/doc_123/contract.docx");
  });

  it("uses embedded PDF text before OCR providers", async () => {
    pdfParseMock.mockResolvedValue({
      text: "Embedded PDF text",
      numpages: 2,
      numrender: 2,
      info: {},
      metadata: null,
      version: "v1.10.100"
    });

    await expect(
      extractRawText({
        storagePath: "user_123/doc_123/report.pdf",
        mimeType: "application/pdf"
      })
    ).resolves.toEqual({
      rawText: "Embedded PDF text",
      pageCount: 2,
      ocrProvider: "PDF_PARSE",
      confidence: 0.95
    });
    expect(mockTextractSend).not.toHaveBeenCalled();
    expect(mockTesseractRecognize).not.toHaveBeenCalled();
  });

  it("falls back from Textract to Tesseract for image files", async () => {
    mockTextractSend.mockRejectedValue(new Error("textract unavailable"));
    mockTesseractRecognize.mockResolvedValue({
      data: {
        text: "Image OCR text",
        confidence: 88
      }
    });

    await expect(
      extractRawText({
        storagePath: "user_123/doc_123/image.png",
        mimeType: "image/png"
      })
    ).resolves.toEqual({
      rawText: "Image OCR text",
      pageCount: null,
      ocrProvider: "TESSERACT",
      confidence: 0.88
    });
  });

  it("uses Tesseract for image files when Textract is not configured", async () => {
    getOptionalTextractConfigMock.mockReturnValue(null);
    mockTesseractRecognize.mockResolvedValue({
      data: {
        text: "Free OCR text",
        confidence: 76
      }
    });

    await expect(
      extractRawText({
        storagePath: "user_123/doc_123/image.png",
        mimeType: "image/png"
      })
    ).resolves.toEqual({
      rawText: "Free OCR text",
      pageCount: null,
      ocrProvider: "TESSERACT",
      confidence: 0.76
    });
    expect(mockTextractSend).not.toHaveBeenCalled();
  });

  it("fails with a human-readable reason when no readable text is found", async () => {
    pdfParseMock.mockResolvedValue({
      text: "   ",
      numpages: 1,
      numrender: 1,
      info: {},
      metadata: null,
      version: "v1.10.100"
    });
    mockTextractSend.mockResolvedValue({
      Blocks: []
    });

    await expect(
      extractRawText({
        storagePath: "user_123/doc_123/scanned.pdf",
        mimeType: "application/pdf"
      })
    ).rejects.toMatchObject({
      message: OCR_FAILURE_REASON,
      code: "PROCESSING_FAILED",
      status: 500
    });
  });
});
