import { DetectDocumentTextCommand, TextractClient } from "@aws-sdk/client-textract";
import mammoth from "mammoth";
import pdfParse from "pdf-parse";
import { AppError } from "@/lib/api-error";
import { getOptionalTextractConfig } from "@/lib/env";
import { downloadPrivateFile } from "@/lib/services/storage-service";

export const OCR_FAILURE_REASON = "We could not extract readable text from this document.";

export type OcrProvider = "MAMMOTH" | "PDF_PARSE" | "TEXTRACT" | "TESSERACT";

export type OcrInput = {
  storagePath: string;
  mimeType: string;
};

export type OcrResult = {
  rawText: string;
  pageCount: number | null;
  ocrProvider: OcrProvider;
  confidence: number | null;
};

type ProviderTextResult = Omit<OcrResult, "rawText"> & {
  rawText: string;
};

const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME_TYPE = "application/pdf";
const TEXTRACT_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/tiff"]);
const TESSERACT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/tiff"]);

function normalizeExtractedText(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function isUsefulText(value: string): boolean {
  return normalizeExtractedText(value).length > 0;
}

function extractionFailed(): AppError {
  return new AppError(OCR_FAILURE_REASON, "PROCESSING_FAILED", 500);
}

async function extractDocxText(fileBuffer: Buffer): Promise<ProviderTextResult> {
  const result = await mammoth.extractRawText({ buffer: fileBuffer });
  const rawText = normalizeExtractedText(result.value);

  if (!isUsefulText(rawText)) {
    throw extractionFailed();
  }

  return {
    rawText,
    pageCount: null,
    ocrProvider: "MAMMOTH",
    confidence: 0.95
  };
}

async function extractPdfEmbeddedText(fileBuffer: Buffer): Promise<ProviderTextResult | null> {
  const result = await pdfParse(fileBuffer);
  const rawText = normalizeExtractedText(result.text);

  if (!isUsefulText(rawText)) {
    return null;
  }

  return {
    rawText,
    pageCount: Number.isInteger(result.numpages) ? result.numpages : null,
    ocrProvider: "PDF_PARSE",
    confidence: 0.95
  };
}

async function extractTextractText(fileBuffer: Buffer, mimeType: string): Promise<ProviderTextResult | null> {
  if (!TEXTRACT_MIME_TYPES.has(mimeType)) {
    return null;
  }

  const textractConfig = getOptionalTextractConfig();
  if (!textractConfig) {
    return null;
  }

  const client = new TextractClient({
    region: textractConfig.region,
    credentials: {
      accessKeyId: textractConfig.accessKeyId,
      secretAccessKey: textractConfig.secretAccessKey
    }
  });

  const response = await client.send(
    new DetectDocumentTextCommand({
      Document: {
        Bytes: fileBuffer
      }
    })
  );
  const blocks = response.Blocks ?? [];
  const lines = blocks.filter((block) => block.BlockType === "LINE" && typeof block.Text === "string");
  const rawText = normalizeExtractedText(lines.map((line) => line.Text).join("\n"));

  if (!isUsefulText(rawText)) {
    return null;
  }

  const confidenceValues = lines
    .map((line) => line.Confidence)
    .filter((confidence): confidence is number => typeof confidence === "number");
  const confidence =
    confidenceValues.length > 0
      ? confidenceValues.reduce((total, value) => total + value, 0) / confidenceValues.length / 100
      : null;
  const pageCount = new Set(
    blocks
      .filter((block) => block.BlockType === "PAGE")
      .map((block) => block.Page)
      .filter((page): page is number => typeof page === "number")
  ).size;

  return {
    rawText,
    pageCount: pageCount > 0 ? pageCount : null,
    ocrProvider: "TEXTRACT",
    confidence
  };
}

async function extractTesseractText(fileBuffer: Buffer, mimeType: string): Promise<ProviderTextResult | null> {
  if (!TESSERACT_MIME_TYPES.has(mimeType)) {
    return null;
  }

  const tesseract = await import("tesseract.js");
  const result = await tesseract.recognize(fileBuffer, "eng");
  const rawText = normalizeExtractedText(result.data.text);

  if (!isUsefulText(rawText)) {
    return null;
  }

  return {
    rawText,
    pageCount: null,
    ocrProvider: "TESSERACT",
    confidence: Number.isFinite(result.data.confidence) ? result.data.confidence / 100 : null
  };
}

async function tryProvider(extract: () => Promise<ProviderTextResult | null>): Promise<ProviderTextResult | null> {
  try {
    return await extract();
  } catch {
    return null;
  }
}

export async function extractRawText(input: OcrInput): Promise<OcrResult> {
  const fileBuffer = await downloadPrivateFile(input.storagePath);

  if (input.mimeType === DOCX_MIME_TYPE) {
    return extractDocxText(fileBuffer);
  }

  if (input.mimeType === PDF_MIME_TYPE) {
    const embeddedText = await tryProvider(() => extractPdfEmbeddedText(fileBuffer));
    if (embeddedText) {
      return embeddedText;
    }

    const textractText = await tryProvider(() => extractTextractText(fileBuffer, input.mimeType));
    if (textractText) {
      return textractText;
    }
  }

  const textractText = await tryProvider(() => extractTextractText(fileBuffer, input.mimeType));
  if (textractText) {
    return textractText;
  }

  const tesseractText = await tryProvider(() => extractTesseractText(fileBuffer, input.mimeType));
  if (tesseractText) {
    return tesseractText;
  }

  throw extractionFailed();
}
