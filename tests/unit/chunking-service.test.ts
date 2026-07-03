import {
  buildDocumentChunkDrafts,
  prepareDocumentChunks,
  replaceDocumentChunks,
  type ChunkingTransactionClient
} from "@/lib/services/chunking-service";

describe("buildDocumentChunkDrafts", () => {
  it("creates multiple ordered chunks for long text", () => {
    const rawText = Array.from({ length: 80 }, (_, index) => `Clause ${index + 1} requires written notice before renewal.`).join(" ");

    const chunks = buildDocumentChunkDrafts(rawText, 4);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]).toMatchObject({
      position: 0,
      pageNumber: 1,
      section: "Passage 1"
    });
    expect(chunks.every((chunk, index) => chunk.position === index)).toBe(true);
    expect(chunks.every((chunk) => chunk.content.length > 0 && chunk.content.length <= 1_400)).toBe(true);
  });

  it("creates one chunk for short readable text", () => {
    const chunks = buildDocumentChunkDrafts("Short but useful contract text.", 1);

    expect(chunks).toEqual([
      {
        content: "Short but useful contract text.",
        pageNumber: 1,
        section: "Passage 1",
        position: 0
      }
    ]);
  });

  it("does not create chunks for empty or whitespace-only text", () => {
    expect(buildDocumentChunkDrafts("", 1)).toEqual([]);
    expect(buildDocumentChunkDrafts(" \n\t \n", 1)).toEqual([]);
  });

  it("keeps deterministic overlap between hard-split chunks", () => {
    const rawText = "a".repeat(3_000);

    const chunks = buildDocumentChunkDrafts(rawText, null);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks).toEqual(buildDocumentChunkDrafts(rawText, null));
    expect(chunks[1]?.content.slice(0, 180)).toBe(chunks[0]?.content.slice(-180));
  });

  it("does not create tiny chunks from frequent PDF line breaks", () => {
    const rawText = Array.from(
      { length: 900 },
      (_, index) => `Short extracted PDF line ${index + 1} with useful contract and checklist context.`
    ).join("\n\n");

    const chunks = buildDocumentChunkDrafts(rawText, 30);

    expect(chunks.length).toBeLessThan(80);
    expect(chunks.every((chunk) => chunk.content.length > 800 || chunk.position === chunks.length - 1)).toBe(true);
  });

  it("throws a processing error for empty prepared text", () => {
    expect(() => prepareDocumentChunks({ rawText: " \n\t \n", pageCount: 1 })).toThrow(
      "Document text was empty after OCR. Upload a readable document and try again."
    );
  });

  it("deletes and recreates plain chunks without requiring embeddings", async () => {
    const deleteManyMock = jest.fn().mockResolvedValue({ count: 3 });
    const createManyMock = jest.fn().mockResolvedValue({ count: 2 });
    const tx = {
      documentChunk: {
        deleteMany: deleteManyMock,
        createMany: createManyMock
      }
    } as unknown as ChunkingTransactionClient;

    await expect(
      replaceDocumentChunks(tx, {
        documentId: "doc_123",
        chunks: [
          {
            content: "chunk 1",
            pageNumber: 1,
            section: "Passage 1",
            position: 0
          },
          {
            content: "chunk 2",
            pageNumber: 2,
            section: "Passage 2",
            position: 1
          }
        ]
      })
    ).resolves.toEqual({
      chunkCount: 2
    });

    expect(deleteManyMock).toHaveBeenCalledWith({
      where: {
        documentId: "doc_123"
      }
    });
    expect(createManyMock).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          documentId: "doc_123",
          content: "chunk 1",
          pageNumber: 1,
          section: "Passage 1",
          position: 0
        }),
        expect.objectContaining({
          documentId: "doc_123",
          content: "chunk 2",
          pageNumber: 2,
          section: "Passage 2",
          position: 1
        })
      ]
    });
    expect(createManyMock.mock.calls[0]?.[0].data[0]).not.toHaveProperty("embedding");
    expect(deleteManyMock.mock.invocationCallOrder[0]).toBeLessThan(createManyMock.mock.invocationCallOrder[0] ?? 0);
  });

  it("batches large chunk replacements to keep database writes bounded", async () => {
    const deleteManyMock = jest.fn().mockResolvedValue({ count: 0 });
    const createManyMock = jest.fn().mockResolvedValue({ count: 100 });
    const tx = {
      documentChunk: {
        deleteMany: deleteManyMock,
        createMany: createManyMock
      }
    } as unknown as ChunkingTransactionClient;
    const chunks = Array.from({ length: 205 }, (_, index) => ({
      content: `chunk ${index + 1}`,
      pageNumber: null,
      section: `Passage ${index + 1}`,
      position: index
    }));

    await expect(
      replaceDocumentChunks(tx, {
        documentId: "doc_large",
        chunks
      })
    ).resolves.toEqual({
      chunkCount: 205
    });

    const batchData = createManyMock.mock.calls.map((call) => call[0].data);
    expect(createManyMock).toHaveBeenCalledTimes(3);
    expect(batchData.map((batch) => batch.length)).toEqual([100, 100, 5]);
    expect(batchData).toEqual([
      expect.arrayContaining([expect.objectContaining({ position: 0 }), expect.objectContaining({ position: 99 })]),
      expect.arrayContaining([expect.objectContaining({ position: 100 }), expect.objectContaining({ position: 199 })]),
      expect.arrayContaining([expect.objectContaining({ position: 200 }), expect.objectContaining({ position: 204 })])
    ]);
    expect(batchData).toEqual([
      expect.arrayContaining([expect.objectContaining({ documentId: "doc_large" })]),
      expect.arrayContaining([expect.objectContaining({ documentId: "doc_large" })]),
      expect.arrayContaining([expect.objectContaining({ documentId: "doc_large" })])
    ]);
    expect(deleteManyMock.mock.invocationCallOrder[0]).toBeLessThan(createManyMock.mock.invocationCallOrder[0] ?? 0);
  });
});
