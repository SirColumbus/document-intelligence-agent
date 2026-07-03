"use client";

import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { ChevronDown, Folder, Grid3X3, LockKeyhole, Plus, UploadCloud, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ACCEPTED_EXTENSIONS, MAX_PIPELINE_DESCRIPTION_LENGTH, MAX_PIPELINE_NAME_LENGTH } from "@/lib/constants";
import { uploadDocument, uploadDocumentsConcurrently } from "@/lib/client/document-upload";
import { hasUploadFormValidationErrors, validateClientUploadFile, validateUploadFormBeforeSubmit } from "@/lib/client/upload-validation";
import type { UploadFormValidationErrors } from "@/lib/client/upload-validation";
import type { ProjectOption, UploadDocumentResponse } from "@/types/api";

type UploadProgress = {
  completed: number;
  total: number;
  activeFileNames: string[];
};

type UploadDocumentsDialogCommonProps = {
  allowMultiple?: boolean;
  buttonLabelClassName?: string;
  buttonClassName?: string;
  buttonLabel?: string;
  dialogTitle?: string;
  showButtonIcon?: boolean;
};

type UploadDocumentsDialogProps = UploadDocumentsDialogCommonProps & (
  | {
      mode?: "standalone";
      projectOptions?: ProjectOption[];
    }
  | {
      mode: "project";
      projectId: string;
      projectName?: string;
      projectOptions?: ProjectOption[];
    }
);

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

function createUploadRequestId(): string {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function getSelectedFilesLabel(files: File[], allowMultiple: boolean): string {
  if (files.length === 0) {
    return allowMultiple ? "Upload files" : "Upload document";
  }

  if (files.length === 1) {
    return files[0]?.name ?? "Selected document";
  }

  return `${files.length} files selected`;
}

function getSelectedFileError(files: File[], allowMultiple: boolean): string | null {
  if (files.length === 0) {
    return allowMultiple ? "At least one document file is required." : "A document file is required.";
  }

  for (const file of files) {
    const fileError = validateClientUploadFile(file);
    if (fileError) {
      return files.length > 1 ? `${file.name}: ${fileError}` : fileError;
    }

    const uploadName = getFileBaseName(file.name).trim();
    if (uploadName.length === 0) {
      return files.length > 1 ? `${file.name}: Document name is required.` : "Document name is required.";
    }

    if (uploadName.length > MAX_PIPELINE_NAME_LENGTH) {
      return files.length > 1
        ? `${file.name}: Document name must be ${MAX_PIPELINE_NAME_LENGTH} characters or fewer.`
        : `Document name must be ${MAX_PIPELINE_NAME_LENGTH} characters or fewer.`;
    }
  }

  return null;
}

function getActiveUploadLabel(activeFileNames: string[], fallback: string): string {
  const firstActiveFileName = activeFileNames[0];
  if (!firstActiveFileName) {
    return fallback;
  }

  if (activeFileNames.length === 1) {
    return firstActiveFileName;
  }

  return `${firstActiveFileName} + ${activeFileNames.length - 1} more`;
}

function getQueueFailureMessage(uploadResults: UploadDocumentResponse[]): string | null {
  const failedQueueResults = uploadResults.filter((result) => !result.queued || result.queueMode === "failed");
  if (failedQueueResults.length === 0) {
    return null;
  }

  const firstFailureReason = failedQueueResults[0]?.failureReason ?? "Retry processing from the document detail page.";
  return failedQueueResults.length === 1
    ? `Document uploaded, but processing was not queued. ${firstFailureReason}`
    : `${failedQueueResults.length} documents were uploaded, but processing was not queued. ${firstFailureReason}`;
}

function getPartialUploadFailureMessage(input: {
  uploadedCount: number;
  totalCount: number;
  failedCount: number;
  firstFailureMessage: string;
}): string {
  const baseMessage = `Uploaded ${input.uploadedCount} of ${input.totalCount} files.`;
  if (input.failedCount <= 1) {
    return `${baseMessage} ${input.firstFailureMessage}`;
  }

  return `${baseMessage} ${input.failedCount} files failed. First error: ${input.firstFailureMessage}`;
}

function validateBatchUploadBeforeSubmit(input: {
  files: File[];
  documentType: string;
  description: string;
}): UploadFormValidationErrors {
  const errors: UploadFormValidationErrors = {};
  const fileError = getSelectedFileError(input.files, true);
  if (fileError) {
    errors.file = fileError;
  }

  if (!documentTypeOptions.some((option) => option.value === input.documentType)) {
    errors.documentType = "Choose a valid document type.";
  }

  if (input.description.length > MAX_PIPELINE_DESCRIPTION_LENGTH) {
    errors.description = `Description must be ${MAX_PIPELINE_DESCRIPTION_LENGTH} characters or fewer.`;
  }

  return errors;
}

export function UploadDocumentsDialog({
  allowMultiple = false,
  buttonLabelClassName,
  buttonClassName,
  buttonLabel,
  dialogTitle,
  projectOptions = [],
  showButtonIcon = true,
  ...modeProps
}: UploadDocumentsDialogProps): JSX.Element {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isUploadingRef = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [documentName, setDocumentName] = useState("");
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<UploadFormValidationErrors>({});

  const isProjectMode = modeProps.mode === "project";
  const projectId = modeProps.mode === "project" ? modeProps.projectId.trim() : "";
  const selectedProject = modeProps.mode === "project" ? projectOptions.find((project) => project.id === projectId) ?? null : null;
  const selectedProjectLabel = modeProps.mode === "project" ? modeProps.projectName ?? selectedProject?.name ?? "Project unavailable" : "";
  const selectedFile = selectedFiles[0] ?? null;
  const selectedFilesLabel = getSelectedFilesLabel(selectedFiles, allowMultiple);
  const isBatchUpload = allowMultiple && selectedFiles.length !== 1;
  const isMultiFileUpload = selectedFiles.length > 1;
  const activeButtonLabel = buttonLabel ?? (allowMultiple ? "Upload documents" : "Upload document");
  const activeDialogTitle = dialogTitle ?? (allowMultiple ? "Upload documents" : "Upload document");
  const loadingTotal = (uploadProgress?.total ?? selectedFiles.length) || 1;
  const completedUploadCount = uploadProgress?.completed ?? 0;
  const loadingFileName = getActiveUploadLabel(uploadProgress?.activeFileNames ?? [], selectedFile?.name ?? "Queued for analysis");
  const loadingDisplayName = allowMultiple
    ? isMultiFileUpload
      ? `${completedUploadCount} of ${loadingTotal} complete`
      : `${Math.min(completedUploadCount + 1, loadingTotal)} of ${loadingTotal}`
    : documentName || "document";
  const loadingAriaLabel = isMultiFileUpload
    ? `Uploading documents, ${completedUploadCount} of ${loadingTotal} complete`
    : allowMultiple
      ? `Uploading ${loadingTotal} documents`
      : `Uploading document ${documentName || "document"}`;

  function resetDialog(): void {
    setIsOpen(false);
    setIsCreating(false);
    setSelectedFiles([]);
    setDocumentName("");
    setUploadProgress(null);
    setProjectError(null);
    setValidationErrors({});
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function selectFiles(files: File[]): void {
    const nextFiles = allowMultiple ? files : files.slice(0, 1);
    setSelectedFiles(nextFiles);

    if (nextFiles.length === 0) {
      setValidationErrors((current) => ({
        ...current,
        file: allowMultiple ? "At least one document file is required." : "A document file is required."
      }));
      return;
    }

    const firstFile = nextFiles[0];
    if (firstFile) {
      setDocumentName(getFileBaseName(firstFile.name));
    }
    setValidationErrors((current) => {
      const fileError = getSelectedFileError(nextFiles, allowMultiple);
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

  async function uploadDocuments(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isUploadingRef.current) {
      return;
    }

    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    const documentType = String(data.get("documentType") ?? "AUTO");

    if (isProjectMode && projectId.length === 0) {
      const nextProjectError = "Project scope is required before uploading documents.";
      setProjectError(nextProjectError);
      toast.error(nextProjectError);
      return;
    }

    setProjectError(null);

    const nextErrors = isBatchUpload || isProjectMode
      ? validateBatchUploadBeforeSubmit({
          files: selectedFiles,
          documentType,
          description
        })
      : validateUploadFormBeforeSubmit({
          file: selectedFile,
          name,
          documentType,
          description
        });
    if (!isBatchUpload && !isProjectMode) {
      const selectedFileError = getSelectedFileError(selectedFiles, false);
      if (selectedFileError) {
        nextErrors.file = selectedFileError;
      }
    }
    setValidationErrors(nextErrors);
    if (hasUploadFormValidationErrors(nextErrors)) {
      toast.error(allowMultiple ? "Fix the highlighted fields before uploading documents." : "Fix the highlighted fields before uploading the document.");
      return;
    }

    if (selectedFiles.length === 0) {
      return;
    }

    isUploadingRef.current = true;
    setIsCreating(true);
    setUploadProgress({
      total: selectedFiles.length,
      completed: 0,
      activeFileNames: selectedFiles[0] ? [selectedFiles[0].name] : []
    });

    const uploadResults: UploadDocumentResponse[] = [];
    try {
      const uploadInputs = selectedFiles.map((file) => ({
        file,
        displayName: isBatchUpload || isProjectMode ? getFileBaseName(file.name) : name,
        description,
        documentType,
        projectId,
        uploadRequestId: createUploadRequestId()
      }));

      if (isMultiFileUpload) {
        const batchResult = await uploadDocumentsConcurrently({
          uploads: uploadInputs,
          onProgress: setUploadProgress
        });
        uploadResults.push(...batchResult.uploadResults);

        if (batchResult.failures.length > 0) {
          const firstFailure = batchResult.failures[0]?.error ?? new Error("Document upload failed.");
          if (uploadResults.length > 0) {
            const queueFailureMessage = getQueueFailureMessage(uploadResults);
            toast.error(getPartialUploadFailureMessage({
              uploadedCount: uploadResults.length,
              totalCount: selectedFiles.length,
              failedCount: batchResult.failures.length,
              firstFailureMessage: firstFailure.message
            }));
            if (queueFailureMessage) {
              toast.error(queueFailureMessage);
            }
            resetDialog();
            router.refresh();
            return;
          }

          throw firstFailure;
        }
      } else {
        const uploadInput = uploadInputs[0];
        if (!uploadInput) {
          return;
        }

        uploadResults.push(await uploadDocument(uploadInput));
      }

      const queueFailureMessage = getQueueFailureMessage(uploadResults);
      if (queueFailureMessage) {
        toast.error(queueFailureMessage);
      }

      const firstResult = uploadResults[0];
      if (isProjectMode || selectedFiles.length > 1) {
        resetDialog();
        router.refresh();
        return;
      }

      if (firstResult) {
        resetDialog();
        router.push(`/dashboard/documents/${firstResult.documentId}`);
        return;
      }

      throw new Error("Document upload failed.");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Document upload failed.";
      if ((isProjectMode || selectedFiles.length > 1) && uploadResults.length > 0) {
        toast.error(getPartialUploadFailureMessage({
          uploadedCount: uploadResults.length,
          totalCount: selectedFiles.length,
          failedCount: selectedFiles.length - uploadResults.length,
          firstFailureMessage: errorMessage
        }));
        resetDialog();
        router.refresh();
        return;
      }

      toast.error(errorMessage);
    } finally {
      isUploadingRef.current = false;
      setIsCreating(false);
      setUploadProgress(null);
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
        <span className={buttonLabelClassName}>{activeButtonLabel}</span>
      </button>

      {isOpen ? (
        <div
          className={
            isCreating
              ? "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-white/80 px-4 py-6 backdrop-blur-[3px]"
              : "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-4 py-6 backdrop-blur-[2px]"
          }
        >
          <div
            className={
              isCreating
                ? "flex w-full max-w-[720px] flex-col items-center gap-5"
                : "max-h-full w-full max-w-[560px] overflow-y-auto rounded-xl border border-stone-200 bg-white p-6 text-left shadow-2xl"
            }
          >
            {isCreating ? (
              <div className="w-full" role="status" aria-live="polite" aria-label={loadingAriaLabel}>
                <div className="mx-auto flex w-full max-w-[660px] flex-col items-center">
                  <Grid3X3 className="h-11 w-11 text-stone-300" strokeWidth={1.25} aria-hidden="true" />
                  <div className="relative mt-14 w-full overflow-hidden rounded-[28px] border border-stone-200/80 bg-white/75 px-7 py-6 shadow-[0_10px_24px_rgba(31,31,29,0.16)]">
                    <div className="pointer-events-none absolute inset-0 p-6 text-stone-300 opacity-35 blur-[2px]" aria-hidden="true">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-medium">{allowMultiple ? "Documents" : documentName || "Document"}</span>
                        <span>{loadingFileName}</span>
                      </div>
                      <div className="mt-8 h-3 w-2/3 rounded bg-stone-200" />
                      <div className="mt-20 ml-auto h-9 w-32 rounded-lg bg-stone-200" />
                    </div>
                    <div className="relative flex min-h-[140px] items-center justify-center text-center">
                      <p className="text-lg font-semibold tracking-[-0.01em] text-[#171717]">
                        {isMultiFileUpload ? "Uploading documents " : allowMultiple ? "Uploading file " : "Uploading document "}
                        <span className="dia-loading-text">{loadingDisplayName}</span>
                      </p>
                      {isMultiFileUpload ? (
                        <p className="absolute bottom-2 max-w-full truncate px-4 text-xs font-medium text-stone-500">
                          Active: {loadingFileName}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-5 flex w-full max-w-[632px] gap-3 rounded-md border border-[#262936] bg-[#101114] px-3.5 py-3 text-left text-xs leading-5 text-[#7f8491] shadow-[0_12px_30px_rgba(16,17,20,0.18)]">
                    <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-[#6f7480]" aria-hidden="true" />
                    <p>
                      Documents are encrypted at rest and only accessible by you and reviewers you explicitly invite.
                      No document is used to train any model.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <>
            <div className="flex items-center justify-between gap-4">
              <h2
                className="leading-7 tracking-[-0.02em] text-stone-950"
                style={{ fontSize: 22, fontWeight: 600 }}
              >
                {activeDialogTitle}
              </h2>
              <button
                type="button"
                onClick={resetDialog}
                className="rounded-md p-1 text-stone-600 transition hover:bg-stone-100 hover:text-stone-950 focus:outline-none focus:ring-2 focus:ring-stone-300"
                aria-label="Close upload document dialog"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form className="mt-7 space-y-4" noValidate onSubmit={(event) => void uploadDocuments(event)}>
              <div>
                <label htmlFor="pipeline-document" className="text-sm font-medium text-stone-950">
                  {allowMultiple ? "Documents" : "Document"} <span className="text-red-600">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-describedby={
                    validationErrors.file
                      ? "pipeline-document-error"
                      : allowMultiple && selectedFiles.length > 1
                        ? "pipeline-document-summary"
                        : undefined
                  }
                  className="mt-2 flex min-h-16 w-full items-center gap-3 rounded-lg border border-dashed border-stone-300 bg-white px-3 text-left transition hover:border-stone-400 hover:bg-stone-50 focus:border-[#1a73e8] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                >
                  <span className="rounded-lg border border-stone-200 bg-stone-50 p-2">
                    <UploadCloud className="h-4 w-4 text-stone-600" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-stone-950">
                      {selectedFilesLabel}
                    </span>
                    <span className="mt-1 block text-xs text-stone-500">
                      {allowMultiple ? "PDF, DOCX, PNG, JPG, JPEG, or TIFF. 20MB max each." : "PDF, DOCX, PNG, JPG, JPEG, or TIFF. 20MB max."}
                    </span>
                  </span>
                </button>
                <input
                  id="pipeline-document"
                  ref={fileInputRef}
                  className="hidden"
                  type="file"
                  accept={ACCEPTED_EXTENSIONS.join(",")}
                  multiple={allowMultiple}
                  onChange={(event) => selectFiles(Array.from(event.target.files ?? []))}
                />
                {allowMultiple && selectedFiles.length > 1 ? (
                  <ul id="pipeline-document-summary" className="mt-2 space-y-1 text-xs text-stone-600">
                    {selectedFiles.slice(0, 3).map((file) => (
                      <li key={`${file.name}-${file.size}`} className="truncate">
                        {file.name}
                      </li>
                    ))}
                    {selectedFiles.length > 3 ? (
                      <li>{selectedFiles.length - 3} more selected</li>
                    ) : null}
                  </ul>
                ) : null}
                {validationErrors.file ? (
                  <p id="pipeline-document-error" className="mt-1.5 text-xs text-red-600">
                    {validationErrors.file}
                  </p>
                ) : null}
              </div>

              {!isProjectMode && !isBatchUpload ? (
                <div>
                  <label htmlFor="pipeline-name" className="text-sm font-medium text-stone-950">
                    Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pipeline-name"
                    name="name"
                    type="text"
                    value={documentName}
                    maxLength={MAX_PIPELINE_NAME_LENGTH}
                    required
                    placeholder="Auto-filled from file name"
                    aria-describedby={validationErrors.name ? "pipeline-name-error" : undefined}
                    aria-invalid={Boolean(validationErrors.name)}
                    onChange={(event) => {
                      setDocumentName(event.target.value);
                      setValidationErrors((current) => {
                        const nextErrors = { ...current };
                        delete nextErrors.name;
                        return nextErrors;
                      });
                    }}
                    className="mt-2 h-9 w-full rounded-lg border border-stone-200 bg-white px-3 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                  />
                  {validationErrors.name ? (
                    <p id="pipeline-name-error" className="mt-1.5 text-xs text-red-600">
                      {validationErrors.name}
                    </p>
                  ) : null}
                </div>
              ) : null}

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
                    className="h-9 w-full appearance-none rounded-lg border border-stone-200 bg-white py-0 pl-3 pr-9 text-sm text-stone-950 outline-none transition focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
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
                  aria-describedby={validationErrors.description ? "pipeline-description-error" : undefined}
                  aria-invalid={Boolean(validationErrors.description)}
                  onChange={() => {
                    setValidationErrors((current) => {
                      const nextErrors = { ...current };
                      delete nextErrors.description;
                      return nextErrors;
                    });
                  }}
                  className="mt-2 w-full resize-none rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                />
                {validationErrors.description ? (
                  <p id="pipeline-description-error" className="mt-1.5 text-xs text-red-600">
                    {validationErrors.description}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                {isProjectMode ? (
                  <div>
                    <div
                      className="flex h-8 max-w-[260px] items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-2.5 text-xs font-medium text-stone-700 shadow-sm"
                      aria-describedby={projectError ? "project-scope-error" : undefined}
                      aria-label={`Project: ${selectedProjectLabel}`}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{selectedProjectLabel}</span>
                    </div>
                    {projectError ? (
                      <p id="project-scope-error" className="mt-1.5 max-w-[260px] text-xs text-red-600">
                        {projectError}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex min-h-8 items-center text-xs font-medium text-stone-500">
                    Personal library
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={resetDialog}
                    className="h-8 w-[70px] rounded-lg border border-stone-200 bg-white text-sm font-medium text-stone-950 shadow-sm transition hover:bg-stone-50 focus:border-[#1a73e8] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/20"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isCreating}
                    className="h-8 min-w-[70px] rounded-lg bg-stone-950 px-3 text-sm font-medium text-white transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/25 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isCreating ? "Uploading..." : "Upload"}
                  </button>
                </div>
              </div>
            </form>
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
