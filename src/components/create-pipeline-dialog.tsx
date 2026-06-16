"use client";

import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { ChevronDown, Plus, UploadCloud, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ACCEPTED_EXTENSIONS, MAX_PIPELINE_DESCRIPTION_LENGTH, MAX_PIPELINE_NAME_LENGTH } from "@/lib/constants";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { hasUploadFormValidationErrors, validateClientUploadFile, validateUploadFormBeforeSubmit } from "@/lib/client/upload-validation";
import type { UploadFormValidationErrors } from "@/lib/client/upload-validation";
import type { UploadDocumentResponse } from "@/types/api";

type CreatePipelineDialogProps = {
  buttonClassName?: string;
  buttonLabel?: string;
  showButtonIcon?: boolean;
};

const documentTypeOptions = [
  { value: "AUTO", label: "Auto-detect" },
  { value: "CONTRACT", label: "Contract" },
  { value: "INVOICE", label: "Invoice" },
  { value: "REPORT", label: "Report" },
  { value: "FINANCIAL_STATEMENT", label: "Financial statement" }
] as const;

function getFileBaseName(fileName: string): string {
  const extensionStart = fileName.lastIndexOf(".");
  return extensionStart > 0 ? fileName.slice(0, extensionStart) : fileName;
}

export function CreatePipelineDialog({
  buttonClassName,
  buttonLabel = "Create pipeline",
  showButtonIcon = true
}: CreatePipelineDialogProps): JSX.Element {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pipelineName, setPipelineName] = useState("");
  const [validationErrors, setValidationErrors] = useState<UploadFormValidationErrors>({});

  function resetDialog(): void {
    setIsOpen(false);
    setSelectedFile(null);
    setPipelineName("");
    setValidationErrors({});
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function selectFile(file: File | null): void {
    setSelectedFile(file);
    if (!file) {
      setValidationErrors((current) => ({
        ...current,
        file: "A document file is required."
      }));
      return;
    }

    setPipelineName(getFileBaseName(file.name));
    setValidationErrors((current) => {
      const fileError = validateClientUploadFile(file);
      const nextErrors = { ...current };
      if (fileError) {
        nextErrors.file = fileError;
      } else {
        delete nextErrors.file;
      }
      delete nextErrors.name;
      return nextErrors;
    });
  }

  async function createPipeline(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    const documentType = String(data.get("documentType") ?? "AUTO");

    const nextErrors = validateUploadFormBeforeSubmit({
      file: selectedFile,
      name,
      documentType,
      description
    });
    setValidationErrors(nextErrors);
    if (hasUploadFormValidationErrors(nextErrors)) {
      toast.error("Fix the highlighted fields before creating the pipeline.");
      return;
    }

    if (!selectedFile) {
      return;
    }

    setIsCreating(true);

    const uploadData = new FormData();
    uploadData.append("file", selectedFile);
    uploadData.append("pipelineName", name);
    uploadData.append("pipelineDescription", description);
    uploadData.append("documentType", documentType);

    try {
      const response = await fetch("/api/documents/upload", {
        method: "POST",
        body: uploadData
      });

      const payload: unknown = await response.json();
      if (
        response.ok &&
        isApiSuccessResponse<UploadDocumentResponse>(
          payload,
          (value): value is UploadDocumentResponse =>
            Boolean(value) &&
            typeof value === "object" &&
            typeof (value as Partial<UploadDocumentResponse>).documentId === "string"
        )
      ) {
        resetDialog();
        router.push(`/documents/${payload.data.documentId}`);
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Pipeline creation failed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Pipeline creation failed.");
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={
          buttonClassName ??
          "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-stone-950 px-4 text-sm font-medium text-white transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-400"
        }
      >
        {showButtonIcon ? <Plus className="h-4 w-4" aria-hidden="true" /> : null}
        {buttonLabel}
      </button>

      {isOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-4 py-6 backdrop-blur-[2px]">
          <div className="max-h-full w-full max-w-[560px] overflow-y-auto rounded-xl border border-stone-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-2xl font-semibold tracking-[-0.02em] text-stone-950">Create pipeline</h2>
              <button
                type="button"
                onClick={resetDialog}
                className="rounded-md p-1 text-stone-600 transition hover:bg-stone-100 hover:text-stone-950 focus:outline-none focus:ring-2 focus:ring-stone-300"
                aria-label="Close create pipeline dialog"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form className="mt-7 space-y-4" noValidate onSubmit={(event) => void createPipeline(event)}>
              <div>
                <label htmlFor="pipeline-document" className="text-sm font-medium text-stone-950">
                  Document <span className="text-red-600">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-describedby={validationErrors.file ? "pipeline-document-error" : undefined}
                  className="mt-2 flex min-h-16 w-full items-center gap-3 rounded-lg border border-dashed border-stone-300 bg-white px-3 text-left transition hover:border-stone-400 hover:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-stone-200"
                >
                  <span className="rounded-lg border border-stone-200 bg-stone-50 p-2">
                    <UploadCloud className="h-4 w-4 text-stone-600" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-stone-950">
                      {selectedFile ? selectedFile.name : "Upload document"}
                    </span>
                    <span className="mt-1 block text-xs text-stone-500">PDF, DOCX, PNG, JPG, JPEG, or TIFF. 20MB max.</span>
                  </span>
                </button>
                <input
                  id="pipeline-document"
                  ref={fileInputRef}
                  className="hidden"
                  type="file"
                  accept={ACCEPTED_EXTENSIONS.join(",")}
                  onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
                />
                {validationErrors.file ? (
                  <p id="pipeline-document-error" className="mt-1.5 text-xs text-red-600">
                    {validationErrors.file}
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor="pipeline-name" className="text-sm font-medium text-stone-950">
                  Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="pipeline-name"
                  name="name"
                  type="text"
                  value={pipelineName}
                  maxLength={MAX_PIPELINE_NAME_LENGTH}
                  required
                  placeholder="Auto-filled from file name"
                  aria-describedby={validationErrors.name ? "pipeline-name-error" : "pipeline-name-help"}
                  aria-invalid={Boolean(validationErrors.name)}
                  onChange={(event) => {
                    setPipelineName(event.target.value);
                    setValidationErrors((current) => {
                      const nextErrors = { ...current };
                      delete nextErrors.name;
                      return nextErrors;
                    });
                  }}
                  className="mt-2 h-9 w-full rounded-lg border border-stone-200 bg-white px-3 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-stone-400 focus:ring-2 focus:ring-stone-200"
                />
                {validationErrors.name ? (
                  <p id="pipeline-name-error" className="mt-1.5 text-xs text-red-600">
                    {validationErrors.name}
                  </p>
                ) : (
                  <p id="pipeline-name-help" className="mt-1.5 text-xs text-stone-500">
                    Auto-filled from the file name. You can edit it.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="document-type" className="text-sm font-medium text-stone-950">
                  Document type <span className="text-red-600">*</span>
                </label>
                <span className="relative mt-2 block">
                  <select
                    id="document-type"
                    name="documentType"
                    defaultValue="AUTO"
                    aria-describedby={validationErrors.documentType ? "document-type-error" : "document-type-help"}
                    aria-invalid={Boolean(validationErrors.documentType)}
                    onChange={() => {
                      setValidationErrors((current) => {
                        const nextErrors = { ...current };
                        delete nextErrors.documentType;
                        return nextErrors;
                      });
                    }}
                    className="h-9 w-full appearance-none rounded-lg border border-stone-200 bg-white py-0 pl-3 pr-9 text-sm text-stone-950 outline-none transition focus:border-stone-400 focus:ring-2 focus:ring-stone-200"
                  >
                    {documentTypeOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500"
                    aria-hidden="true"
                  />
                </span>
                {validationErrors.documentType ? (
                  <p id="document-type-error" className="mt-1.5 text-xs text-red-600">
                    {validationErrors.documentType}
                  </p>
                ) : (
                  <p id="document-type-help" className="mt-1.5 text-xs text-stone-500">
                    Choose a type only if you want to override auto-detection.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="pipeline-description" className="text-sm font-medium text-stone-950">
                  Description <span className="font-normal text-stone-500">(optional)</span>
                </label>
                <textarea
                  id="pipeline-description"
                  name="description"
                  rows={3}
                  maxLength={MAX_PIPELINE_DESCRIPTION_LENGTH}
                  placeholder="Q2 vendor agreement for renewal review"
                  aria-describedby={validationErrors.description ? "pipeline-description-error" : "pipeline-description-help"}
                  aria-invalid={Boolean(validationErrors.description)}
                  onChange={() => {
                    setValidationErrors((current) => {
                      const nextErrors = { ...current };
                      delete nextErrors.description;
                      return nextErrors;
                    });
                  }}
                  className="mt-2 w-full resize-none rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-stone-400 focus:ring-2 focus:ring-stone-200"
                />
                {validationErrors.description ? (
                  <p id="pipeline-description-error" className="mt-1.5 text-xs text-red-600">
                    {validationErrors.description}
                  </p>
                ) : (
                  <p id="pipeline-description-help" className="mt-1.5 text-xs text-stone-500">
                    {MAX_PIPELINE_DESCRIPTION_LENGTH} characters max.
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={resetDialog}
                  className="h-9 rounded-lg border border-stone-200 bg-white px-3 text-sm font-medium text-stone-950 transition hover:bg-stone-50 focus:outline-none focus:ring-2 focus:ring-stone-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="h-9 rounded-lg bg-stone-950 px-3 text-sm font-medium text-white transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isCreating ? "Creating..." : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
