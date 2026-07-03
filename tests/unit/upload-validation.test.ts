import {
  parseUploadDocumentTypeHint,
  parseUploadName,
  validateUploadDescription,
  validateUploadFile
} from "@/lib/validation/upload";
import { MAX_PIPELINE_DESCRIPTION_LENGTH, MAX_PIPELINE_NAME_LENGTH, MAX_UPLOAD_BYTES } from "@/lib/constants";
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

  it("rejects unsupported file extensions", () => {
    expect(() =>
      validateUploadFile({
        name: "contract.txt",
        type: "application/pdf",
        size: 1024
      })
    ).toThrow("Unsupported file extension.");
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

  it("rejects missing file names", () => {
    expect(() =>
      validateUploadFile({
        name: " ",
        type: "application/pdf",
        size: 1024
      })
    ).toThrow("File name is required.");
  });
});

describe("parseUploadName", () => {
  it("validates explicit upload names", () => {
    expect(parseUploadName(" Quarterly report ", "fallback.pdf")).toBe("Quarterly report");
  });

  it("validates fallback file names", () => {
    expect(() => parseUploadName(null, "x".repeat(MAX_PIPELINE_NAME_LENGTH + 1))).toThrow(
      "Document name must be 50 characters or fewer."
    );
  });
});

describe("parseUploadDocumentTypeHint", () => {
  it("maps AUTO to UNKNOWN for server persistence", () => {
    expect(parseUploadDocumentTypeHint("AUTO")).toBe("UNKNOWN");
  });

  it("accepts supported document type hints", () => {
    expect(parseUploadDocumentTypeHint("INVOICE")).toBe("INVOICE");
  });

  it("rejects unsupported document type hints", () => {
    expect(() => parseUploadDocumentTypeHint("UNKNOWN")).toThrow("Unsupported document type.");
  });
});

describe("validateUploadDescription", () => {
  it("returns trimmed bounded descriptions for persistence", () => {
    expect(validateUploadDescription(null)).toBeNull();
    expect(validateUploadDescription(" Customer agreement ")).toBe("Customer agreement");
    expect(validateUploadDescription("x".repeat(MAX_PIPELINE_DESCRIPTION_LENGTH))).toBe("x".repeat(MAX_PIPELINE_DESCRIPTION_LENGTH));
  });

  it("rejects overlong descriptions", () => {
    expect(() => validateUploadDescription("x".repeat(MAX_PIPELINE_DESCRIPTION_LENGTH + 1))).toThrow(
      "Description must be 500 characters or fewer."
    );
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
      name: "Document name is required.",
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
