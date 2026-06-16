"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { ACCEPTED_EXTENSIONS } from "@/lib/constants";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { validateClientUploadFile } from "@/lib/client/upload-validation";
import type { UploadDocumentResponse } from "@/types/api";

export function UploadForm(): JSX.Element {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  async function uploadFile(file: File): Promise<void> {
    const validationError = validateClientUploadFile(file);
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
        router.push(`/documents/${payload.data.documentId}`);
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Upload failed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      setIsUploading(false);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={isUploading}
        onClick={() => inputRef.current?.click()}
        className="flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center shadow-sm transition hover:border-stone-400 hover:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-stone-400 focus:ring-offset-2 focus:ring-offset-[#f6f5f2] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="mb-5 rounded-xl border border-stone-200 bg-stone-50 p-3">
          <UploadCloud className="h-7 w-7 text-stone-700" aria-hidden="true" />
        </span>
        <span className="text-lg font-medium text-stone-950">{isUploading ? "Uploading..." : "Choose a document"}</span>
        <span className="mt-2 max-w-md text-sm leading-6 text-stone-500">
          The document is stored privately, assigned to your account, and moved through visible processing states.
        </span>
        <span className="mt-6 rounded-full border border-stone-200 bg-stone-50 px-4 py-2 text-xs text-stone-600">
          PDF · DOCX · Images · 20MB max
        </span>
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
    </>
  );
}
