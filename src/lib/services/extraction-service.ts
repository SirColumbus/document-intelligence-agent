import type { DocumentType } from "@prisma/client";

export type ExtractionDraft = {
  documentType: DocumentType;
  fields: Record<string, string | number | boolean | null | string[]>;
  confidence: number;
};

export async function extractStructuredFields(rawText: string): Promise<ExtractionDraft> {
  void rawText;

  return {
    documentType: "UNKNOWN",
    fields: {},
    confidence: 0
  };
}
