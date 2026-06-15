"use client";

import { useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { ACCEPTED_EXTENSIONS, MAX_UPLOAD_BYTES } from "@/lib/constants";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import type { UploadDocumentResponse } from "@/types/api";

export default function UploadPage(): JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  function validateClientFile(file: File): string | null {
    if (file.size > MAX_UPLOAD_BYTES) {
      return "File must be 20MB or smaller.";
    }

    const fileName = file.name.toLowerCase();
    const hasAcceptedExtension = ACCEPTED_EXTENSIONS.some((extension) => fileName.endsWith(extension));
    if (!hasAcceptedExtension) {
      return "Upload a PDF, PNG, JPG, JPEG, TIFF, or DOCX file.";
    }

    return null;
  }

  async function uploadFile(file: File): Promise<void> {
    const validationError = validateClientFile(file);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setIsUploading(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData
      });

      const payload: unknown = await response.json();
      if (
        response.ok &&
        isApiSuccessResponse<UploadDocumentResponse>(
          payload,
          (data): data is UploadDocumentResponse =>
            Boolean(data) &&
            typeof data === "object" &&
            typeof (data as Partial<UploadDocumentResponse>).documentId === "string"
        )
      ) {
        window.location.href = `/documents/${payload.data.documentId}`;
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Upload failed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-6 py-10">
      <h1 className="text-2xl font-semibold text-ink">Upload document</h1>
      <p className="mt-2 text-sm text-slate-600">Accepted files: PDF, PNG, JPG, JPEG, TIFF, DOCX. Max size: 20MB.</p>

      <button
        type="button"
        disabled={isUploading}
        onClick={() => inputRef.current?.click()}
        className="mt-8 flex min-h-80 flex-col items-center justify-center rounded-lg border-2 border-dashed border-line bg-white p-8 text-center shadow-sm transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-60"
      >
        <UploadCloud className="mb-4 h-10 w-10 text-accent" aria-hidden="true" />
        <span className="text-lg font-semibold text-ink">{isUploading ? "Uploading..." : "Choose a document"}</span>
        <span className="mt-2 text-sm text-slate-600">The server validates files again before storage.</span>
      </button>

      <input
        ref={inputRef}
        className="hidden"
        type="file"
        accept={ACCEPTED_EXTENSIONS.join(",")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            void uploadFile(file);
          }
        }}
      />
    </main>
  );
}
