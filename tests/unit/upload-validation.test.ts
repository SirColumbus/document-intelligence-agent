import { validateUploadFile } from "@/lib/validation/upload";

describe("validateUploadFile", () => {
  it("accepts a supported PDF under 20MB", () => {
    expect(() =>
      validateUploadFile({
        name: "contract.pdf",
        type: "application/pdf",
        size: 1024
      })
    ).not.toThrow();
  });

  it("rejects unsupported MIME types", () => {
    expect(() =>
      validateUploadFile({
        name: "notes.txt",
        type: "text/plain",
        size: 1024
      })
    ).toThrow("Unsupported file type.");
  });

  it("rejects files larger than 20MB", () => {
    expect(() =>
      validateUploadFile({
        name: "large.pdf",
        type: "application/pdf",
        size: 21 * 1024 * 1024
      })
    ).toThrow("File must be 20MB or smaller.");
  });
});
