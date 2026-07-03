import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "@/lib/api-error";

export type DocumentChunkDraft = {
  content: string;
  pageNumber: number | null;
  section: string | null;
  position: number;
};

export type ChunkingTransactionClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type ReplaceDocumentChunksResult = {
  chunkCount: number;
};

const MAX_CHUNK_CHARACTERS = 1_400;
const CHUNK_OVERLAP_CHARACTERS = 180;
const MIN_CHUNK_CHARACTERS = 80;
const PREFERRED_BREAK_LOOKBACK_CHARACTERS = 420;
const CHUNK_CREATE_BATCH_SIZE = 100;

function normalizeWhitespace(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function findChunkEnd(text: string, start: number): number {
  const hardEnd = Math.min(text.length, start + MAX_CHUNK_CHARACTERS);
  if (hardEnd === text.length) {
    return hardEnd;
  }

  const preferredBreak = Math.max(
    text.lastIndexOf("\n\n", hardEnd),
    text.lastIndexOf(". ", hardEnd),
    text.lastIndexOf("? ", hardEnd),
    text.lastIndexOf("! ", hardEnd)
  );

  if (
    preferredBreak > start + MIN_CHUNK_CHARACTERS &&
    preferredBreak >= hardEnd - PREFERRED_BREAK_LOOKBACK_CHARACTERS
  ) {
    return preferredBreak + 1;
  }

  const softBreak = text.lastIndexOf(" ", hardEnd);
  return softBreak > start + MIN_CHUNK_CHARACTERS ? softBreak : hardEnd;
}

function estimatePageNumber(startIndex: number, textLength: number, pageCount: number | null): number | null {
  if (!pageCount || pageCount < 1 || textLength < 1) {
    return null;
  }

  return Math.min(pageCount, Math.max(1, Math.floor((startIndex / textLength) * pageCount) + 1));
}

export function buildDocumentChunkDrafts(rawText: string, pageCount: number | null): DocumentChunkDraft[] {
  const text = normalizeWhitespace(rawText);
  if (text.length < MIN_CHUNK_CHARACTERS) {
    return text.length > 0
      ? [
          {
            content: text,
            pageNumber: estimatePageNumber(0, text.length, pageCount),
            section: "Passage 1",
            position: 0
          }
        ]
      : [];
  }

  const chunks: DocumentChunkDraft[] = [];
  let start = 0;

  while (start < text.length) {
    const end = findChunkEnd(text, start);
    const content = text.slice(start, end).trim();

    if (content.length >= MIN_CHUNK_CHARACTERS || chunks.length === 0) {
      chunks.push({
        content,
        pageNumber: estimatePageNumber(start, text.length, pageCount),
        section: `Passage ${chunks.length + 1}`,
        position: chunks.length
      });
    }

    if (end >= text.length) {
      break;
    }

    start = Math.max(end - CHUNK_OVERLAP_CHARACTERS, start + 1);
    while (start < text.length && /\s/.test(text[start] ?? "")) {
      start += 1;
    }
  }

  return chunks;
}

export function prepareDocumentChunks(input: {
  rawText: string;
  pageCount: number | null;
}): DocumentChunkDraft[] {
  const chunks = buildDocumentChunkDrafts(input.rawText, input.pageCount);
  if (chunks.length === 0) {
    throw new AppError("Document text was empty after OCR. Upload a readable document and try again.", "PROCESSING_FAILED", 422);
  }

  return chunks;
}

export async function replaceDocumentChunks(
  tx: ChunkingTransactionClient,
  input: {
    documentId: string;
    chunks: DocumentChunkDraft[];
  }
): Promise<ReplaceDocumentChunksResult> {
  if (input.chunks.length === 0) {
    throw new AppError("Document text was empty after OCR. Upload a readable document and try again.", "PROCESSING_FAILED", 422);
  }

  await tx.documentChunk.deleteMany({
    where: {
      documentId: input.documentId
    }
  });

  const rows = input.chunks.map((chunk) => ({
    id: randomUUID(),
    documentId: input.documentId,
    content: chunk.content,
    pageNumber: chunk.pageNumber,
    section: chunk.section,
    position: chunk.position
  }));

  for (let start = 0; start < rows.length; start += CHUNK_CREATE_BATCH_SIZE) {
    await tx.documentChunk.createMany({
      data: rows.slice(start, start + CHUNK_CREATE_BATCH_SIZE)
    });
  }

  return {
    chunkCount: input.chunks.length
  };
}
