export type OcrInput = {
  storagePath: string;
  mimeType: string;
};

export type OcrResult = {
  rawText: string;
  pageCount: number | null;
};

export async function extractRawText(input: OcrInput): Promise<OcrResult> {
  void input;

  return {
    rawText: "OCR placeholder: provider integration will extract document text in the next slice.",
    pageCount: null
  };
}
