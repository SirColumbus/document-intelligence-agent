"use client";

import type { FormEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { Archive, EllipsisVertical, Pencil, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import { MAX_PROJECT_DESCRIPTION_LENGTH, MAX_PROJECT_NAME_LENGTH } from "@/lib/constants";
import type { ArchiveProjectResponse, UpdateProjectResponse } from "@/types/api";

type ProjectCardActionsProps = {
  project: {
    id: string;
    name: string;
    description: string | null;
  };
  variant?: "card" | "inline";
};

function isUpdateProjectResponse(value: unknown): value is UpdateProjectResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<UpdateProjectResponse>;
  return (
    typeof candidate.projectId === "string" &&
    typeof candidate.name === "string" &&
    (candidate.description === null || typeof candidate.description === "string") &&
    typeof candidate.updatedAt === "string"
  );
}

function isArchiveProjectResponse(value: unknown): value is ArchiveProjectResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<ArchiveProjectResponse>;
  return candidate.archived === true && typeof candidate.projectId === "string" && typeof candidate.archivedAt === "string";
}

export function ProjectCardActions({ project, variant = "card" }: ProjectCardActionsProps): JSX.Element {
  const router = useRouter();
  const nameInputId = useId();
  const descriptionInputId = useId();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);

  useEffect(() => {
    if (!menuOpen) {
      return undefined;
    }

    function closeOnOutsidePointer(event: PointerEvent): void {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }

      setMenuOpen(false);
    }

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  function openEditDialog(): void {
    setMenuOpen(false);
    setName(project.name);
    setDescription(project.description ?? "");
    setNameError(null);
    setDescriptionError(null);
    setEditOpen(true);
  }

  function openArchiveDialog(): void {
    setMenuOpen(false);
    setArchiveOpen(true);
  }

  async function archiveProject(): Promise<void> {
    setIsArchiving(true);
    try {
      const response = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ action: "archiveProject" })
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<ArchiveProjectResponse>(payload, isArchiveProjectResponse)) {
        toast.success("Project archived.");
        setArchiveOpen(false);
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not archive project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not archive project.");
    } finally {
      setIsArchiving(false);
    }
  }

  async function updateProject(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const nextName = name.trim();
    const nextDescription = description.trim();
    const nextNameError =
      nextName.length === 0
        ? "Project name is required."
        : nextName.length > MAX_PROJECT_NAME_LENGTH
          ? `Project name must be ${MAX_PROJECT_NAME_LENGTH} characters or fewer.`
          : null;
    const nextDescriptionError =
      nextDescription.length > MAX_PROJECT_DESCRIPTION_LENGTH
        ? `Project description must be ${MAX_PROJECT_DESCRIPTION_LENGTH} characters or fewer.`
        : null;

    setNameError(nextNameError);
    setDescriptionError(nextDescriptionError);
    if (nextNameError || nextDescriptionError) {
      return;
    }

    setIsUpdating(true);
    try {
      const response = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          action: "updateProject",
          name: nextName,
          description: nextDescription.length > 0 ? nextDescription : null
        })
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<UpdateProjectResponse>(payload, isUpdateProjectResponse)) {
        toast.success("Project updated.");
        setEditOpen(false);
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not update project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update project.");
    } finally {
      setIsUpdating(false);
    }
  }

  return (
    <>
      <div ref={menuRef} className={variant === "inline" ? "relative z-10" : "absolute right-3 top-3 z-10"}>
        <button
          type="button"
          aria-label={`Open actions for ${project.name}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((current) => !current)}
          className={
            variant === "inline"
              ? "inline-flex h-8 w-8 items-center justify-center rounded-md text-[#111] transition hover:bg-[#f2f2f0] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#777]"
              : "pointer-events-none inline-flex h-8 w-8 items-center justify-center rounded-lg bg-transparent text-[#222] opacity-0 transition hover:bg-[#f4f4f4] focus:pointer-events-auto focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-[#d7d7d7] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
          }
        >
          <EllipsisVertical className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        </button>

        {menuOpen ? (
          <div
            role="menu"
            aria-label={`Actions for ${project.name}`}
            className="absolute right-0 top-9 z-30 min-w-[132px] rounded-[10px] border border-[#e2e2e2] bg-white p-1 shadow-[0_2px_8px_rgba(0,0,0,0.16)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={openEditDialog}
              className="flex h-9 w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-sm text-[#171717] hover:bg-[#f7f7f7] focus:bg-[#f7f7f7] focus:outline-none"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={openArchiveDialog}
              className="flex h-9 w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-sm text-[#171717] hover:bg-[#f7f7f7] focus:bg-[#f7f7f7] focus:outline-none"
            >
              <Archive className="h-4 w-4" aria-hidden="true" />
              Archive
            </button>
          </div>
        ) : null}
      </div>

      {archiveOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-4 py-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="archive-project-title"
            className="w-full max-w-[400px] rounded-[11px] border border-[#eeeeee] bg-white px-6 py-5 text-left shadow-[0_18px_28px_rgba(0,0,0,0.16)]"
          >
            <h2 id="archive-project-title" className="text-[24px] font-semibold leading-7 tracking-[-0.02em] text-[#171717]">
              Archive project
            </h2>
            <p className="mt-2 text-[14px] leading-5 text-[#555]">Are you sure you want to archive {project.name}?</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isArchiving}
                onClick={() => setArchiveOpen(false)}
                className="h-8 rounded-[7px] border border-[#dddddd] bg-white px-3 text-[15px] font-medium text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition hover:bg-[#f7f7f7] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isArchiving}
                onClick={() => void archiveProject()}
                className="h-8 rounded-[7px] bg-[#d23b3b] px-4 text-[15px] font-normal text-white transition hover:bg-[#bd3030] focus:outline-none focus:ring-2 focus:ring-[#d23b3b]/30 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {isArchiving ? "Archiving" : "Archive"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {editOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-4 py-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-project-title"
            className="max-h-full w-full max-w-[520px] overflow-y-auto rounded-xl border border-stone-200 bg-white p-6 text-left shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4">
              <h2 id="edit-project-title" className="text-[22px] font-semibold leading-7 tracking-[-0.02em] text-stone-950">
                Edit details
              </h2>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="rounded-md p-1 text-stone-600 transition hover:bg-stone-100 hover:text-stone-950 focus:outline-none focus:ring-2 focus:ring-stone-300"
                aria-label="Close edit project dialog"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form className="mt-4 space-y-4" noValidate onSubmit={(event) => void updateProject(event)}>
              <div>
                <label htmlFor={nameInputId} className="text-sm font-medium text-stone-950">
                  Name
                </label>
                <input
                  id={nameInputId}
                  name="name"
                  type="text"
                  value={name}
                  maxLength={MAX_PROJECT_NAME_LENGTH}
                  required
                  aria-describedby={nameError ? `${nameInputId}-error` : undefined}
                  aria-invalid={Boolean(nameError)}
                  onChange={(event) => {
                    setName(event.target.value);
                    setNameError(null);
                  }}
                  className="mt-2 h-8 w-full rounded-lg border border-stone-200 bg-white px-3 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                />
                {nameError ? (
                  <p id={`${nameInputId}-error`} className="mt-1.5 text-xs text-red-600">
                    {nameError}
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor={descriptionInputId} className="text-sm font-medium text-stone-950">
                  Description
                </label>
                <textarea
                  id={descriptionInputId}
                  name="description"
                  rows={5}
                  value={description}
                  maxLength={MAX_PROJECT_DESCRIPTION_LENGTH}
                  aria-describedby={descriptionError ? `${descriptionInputId}-error` : undefined}
                  aria-invalid={Boolean(descriptionError)}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    setDescriptionError(null);
                  }}
                  className="mt-2 w-full resize-none rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm leading-5 text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                />
                {descriptionError ? (
                  <p id={`${descriptionInputId}-error`} className="mt-1.5 text-xs text-red-600">
                    {descriptionError}
                  </p>
                ) : null}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => setEditOpen(false)}
                  className="h-8 w-[70px] rounded-lg border border-stone-200 bg-white text-sm font-medium text-stone-950 shadow-sm transition hover:bg-stone-50 focus:border-[#1a73e8] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/20 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="h-8 w-[56px] rounded-lg bg-stone-950 text-sm font-medium text-white transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/25 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isUpdating ? "Saving" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
