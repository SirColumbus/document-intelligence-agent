import { validateUploadFile } from "@/lib/validation/upload";
import { MAX_PIPELINE_DESCRIPTION_LENGTH, MAX_UPLOAD_BYTES } from "@/lib/constants";
import { validateClientUploadFile, validateUploadFormBeforeSubmit } from "@/lib/client/upload-validation";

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

describe("validateClientUploadFile", () => {
  it("accepts allowed file types at 20MB or smaller", () => {
    expect(
      validateClientUploadFile({
        name: "invoice.docx",
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: MAX_UPLOAD_BYTES
      })
    ).toBeNull();
  });

  it("rejects unsupported extensions before upload", () => {
    expect(
      validateClientUploadFile({
        name: "notes.txt",
        type: "text/plain",
        size: 1024
      })
    ).toBe("Upload a PDF, PNG, JPG, JPEG, TIFF, or DOCX file.");
  });
});

describe("validateUploadFormBeforeSubmit", () => {
  it("validates file, name, document type, and description before submit", () => {
    expect(
      validateUploadFormBeforeSubmit({
        file: null,
        name: "",
        documentType: "UNKNOWN",
        description: "x".repeat(MAX_PIPELINE_DESCRIPTION_LENGTH + 1)
      })
    ).toEqual({
      file: "A document file is required.",
      name: "Name is required.",
      documentType: "Choose a valid document type.",
      description: `Description must be ${MAX_PIPELINE_DESCRIPTION_LENGTH} characters or fewer.`
    });
  });

  it("accepts a valid AUTO document type form", () => {
    expect(
      validateUploadFormBeforeSubmit({
        file: {
          name: "report.pdf",
          type: "application/pdf",
          size: 1024
        },
        name: "Quarterly report",
        documentType: "AUTO",
        description: ""
      })
    ).toEqual({});
  });
});
