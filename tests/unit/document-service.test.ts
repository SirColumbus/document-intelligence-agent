import { AppError } from "@/lib/api-error";
import {
  assertDocumentCanStartProcessing,
  assertDocumentOwnership,
  canStartProcessing
} from "@/lib/services/document-service";

describe("documentService", () => {
  describe("ownership", () => {
    it("allows matching owners", () => {
      expect(() => assertDocumentOwnership({ userId: "user_123" }, "user_123")).not.toThrow();
    });

    it("rejects non-owners", () => {
      expect(() => assertDocumentOwnership({ userId: "user_123" }, "user_456")).toThrow(AppError);
    });
  });

  describe("processing status transitions", () => {
    it("allows pending and failed documents to start processing", () => {
      expect(canStartProcessing("PENDING")).toBe(true);
      expect(canStartProcessing("FAILED")).toBe(true);
    });

    it("blocks documents that are already processing or extracted", () => {
      expect(canStartProcessing("PROCESSING")).toBe(false);
      expect(canStartProcessing("EXTRACTED")).toBe(false);
    });

    it("throws a conflict error when processing cannot start", () => {
      expect(() => assertDocumentCanStartProcessing({ status: "PROCESSING" })).toThrow(AppError);
    });
  });
});
