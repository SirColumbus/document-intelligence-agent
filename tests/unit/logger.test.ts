import { AppError } from "@/lib/api-error";
import { logServerError, logServerInfo } from "@/lib/server/logger";

describe("server logger", () => {
  let consoleErrorSpy: jest.SpyInstance<void, Parameters<typeof console.error>>;
  let consoleInfoSpy: jest.SpyInstance<void, Parameters<typeof console.info>>;

  beforeEach(() => {
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    consoleInfoSpy = jest.spyOn(console, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    consoleInfoSpy.mockRestore();
  });

  it("redacts unexpected error messages and sensitive context keys", () => {
    logServerError("Provider request failed.", new Error("provider payload included raw contract text and token"), {
      documentId: "doc_123",
      prompt: "raw prompt",
      rawTextCharacters: 128,
      accessToken: "secret-token"
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith("Provider request failed.", {
      error: "Unexpected error",
      context: {
        documentId: "doc_123",
        prompt: "[redacted]",
        rawTextCharacters: "[redacted]",
        accessToken: "[redacted]"
      }
    });
  });

  it("keeps controlled app error messages", () => {
    logServerError("Document processing failed.", new AppError("Document processing failed. Please try again.", "PROCESSING_FAILED", 500), {
      documentId: "doc_123"
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith("Document processing failed.", {
      error: "Document processing failed. Please try again.",
      context: {
        documentId: "doc_123"
      }
    });
  });

  it("keeps safe nested network diagnostics without logging raw error messages", () => {
    const dnsError = Object.assign(new Error("getaddrinfo ENOTFOUND example.supabase.co"), {
      code: "ENOTFOUND",
      hostname: "example.supabase.co"
    });
    const providerError = Object.assign(new TypeError("fetch failed"), {
      cause: dnsError
    });

    logServerError("Provider request failed.", providerError);

    expect(consoleErrorSpy).toHaveBeenCalledWith("Provider request failed.", {
      error: "Unexpected error",
      context: {},
      diagnostics: {
        name: "TypeError",
        causeCode: "ENOTFOUND",
        causeHostname: "example.supabase.co"
      }
    });
  });

  it("redacts sensitive info context keys", () => {
    logServerInfo("Document processing stage completed.", {
      documentId: "doc_123",
      providerPayload: "provider output",
      chunkCount: 10
    });

    expect(consoleInfoSpy).toHaveBeenCalledWith("Document processing stage completed.", {
      context: {
        documentId: "doc_123",
        providerPayload: "[redacted]",
        chunkCount: "10"
      }
    });
  });
});
