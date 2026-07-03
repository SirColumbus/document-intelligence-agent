"use client";

import type { FormEvent } from "react";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MAX_PROJECT_DESCRIPTION_LENGTH, MAX_PROJECT_NAME_LENGTH } from "@/lib/constants";
import { isApiErrorResponse, isApiSuccessResponse } from "@/lib/client/api";
import type { CreateProjectResponse } from "@/types/api";

type CreateProjectDialogProps = {
  buttonClassName?: string;
  buttonLabel?: string;
  showButtonIcon?: boolean;
};

type ProjectFormErrors = Partial<Record<"name" | "description", string>>;

function isCreateProjectResponse(value: unknown): value is CreateProjectResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<CreateProjectResponse>;
  const project = candidate.project;
  return (
    Boolean(project) &&
    typeof project === "object" &&
    typeof project.id === "string" &&
    typeof project.name === "string" &&
    (project.description === null || typeof project.description === "string") &&
    typeof project.documentCount === "number" &&
    typeof project.createdAt === "string" &&
    typeof project.updatedAt === "string"
  );
}

function validateProjectForm(name: string, description: string): ProjectFormErrors {
  const errors: ProjectFormErrors = {};

  if (name.length === 0) {
    errors.name = "Project name is required.";
  } else if (name.length > MAX_PROJECT_NAME_LENGTH) {
    errors.name = `Project name must be ${MAX_PROJECT_NAME_LENGTH} characters or fewer.`;
  }

  if (description.length > MAX_PROJECT_DESCRIPTION_LENGTH) {
    errors.description = `Project description must be ${MAX_PROJECT_DESCRIPTION_LENGTH} characters or fewer.`;
  }

  return errors;
}

export function CreateProjectDialog({
  buttonClassName,
  buttonLabel = "New project",
  showButtonIcon = true
}: CreateProjectDialogProps): JSX.Element {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<ProjectFormErrors>({});

  function resetDialog(): void {
    setIsOpen(false);
    setIsCreating(false);
    setName("");
    setDescription("");
    setErrors({});
  }

  async function createProject(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const nextName = name.trim();
    const nextDescription = description.trim();
    const nextErrors = validateProjectForm(nextName, nextDescription);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast.error("Fix the highlighted fields before creating the project.");
      return;
    }

    setIsCreating(true);
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: nextName,
          description: nextDescription.length > 0 ? nextDescription : null
        })
      });
      const payload: unknown = await response.json();

      if (response.ok && isApiSuccessResponse<CreateProjectResponse>(payload, isCreateProjectResponse)) {
        toast.success("Project created.");
        resetDialog();
        router.refresh();
        return;
      }

      throw new Error(isApiErrorResponse(payload) ? payload.error : "Could not create project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create project.");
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
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-4 py-6">
          <div className="max-h-full w-full max-w-[520px] overflow-y-auto rounded-xl border border-[#d8d8d8] bg-white px-6 py-7 text-left shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-[22px] font-semibold leading-7 tracking-[-0.02em] text-stone-950">Create a project</h2>
              <button
                type="button"
                onClick={resetDialog}
                className="rounded-md p-1 text-stone-600 transition hover:bg-stone-100 hover:text-stone-950 focus:outline-none focus:ring-2 focus:ring-stone-300"
                aria-label="Close create project dialog"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form className="mt-7 space-y-6" noValidate onSubmit={(event) => void createProject(event)}>
              <div className="rounded-[10px] border border-[#e1e1e1] bg-[#FCFCFB] px-3 py-2.5 text-[#171717]">
                <h3 className="text-sm font-semibold leading-5">How to use projects</h3>
                <div className="mt-1.5 text-sm leading-[18px] text-[#555]">
                  <p>
                    Projects help organize your uploaded documents and matrix work into a focused workspace your team can return to.
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="project-name" className="text-sm font-medium text-stone-950">
                  What are you working on?
                </label>
                <input
                  id="project-name"
                  type="text"
                  value={name}
                  maxLength={MAX_PROJECT_NAME_LENGTH}
                  required
                  placeholder="Name your project"
                  aria-describedby={errors.name ? "project-name-error" : undefined}
                  aria-invalid={Boolean(errors.name)}
                  onChange={(event) => {
                    setName(event.target.value);
                    setErrors((current) => {
                      const next = { ...current };
                      delete next.name;
                      return next;
                    });
                  }}
                  className="mt-2 h-9 w-full rounded-lg border border-stone-200 bg-white px-3 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                />
                {errors.name ? <p id="project-name-error" className="mt-1.5 text-xs text-red-600">{errors.name}</p> : null}
              </div>

              <div>
                <label htmlFor="project-description" className="text-sm font-medium text-stone-950">
                  What are you trying to achieve?
                </label>
                <textarea
                  id="project-description"
                  rows={3}
                  value={description}
                  maxLength={MAX_PROJECT_DESCRIPTION_LENGTH}
                  placeholder="Describe your project, goals, subject, etc..."
                  aria-describedby={errors.description ? "project-description-error" : undefined}
                  aria-invalid={Boolean(errors.description)}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    setErrors((current) => {
                      const next = { ...current };
                      delete next.description;
                      return next;
                    });
                  }}
                  className="mt-2 w-full resize-none rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-950 outline-none transition placeholder:text-stone-500 focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/20 focus:shadow-[0_0_0_1px_rgba(26,115,232,0.2)]"
                />
                {errors.description ? <p id="project-description-error" className="mt-1.5 text-xs text-red-600">{errors.description}</p> : null}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={resetDialog}
                  className="h-8 w-[74px] rounded-lg border border-stone-200 bg-white text-sm font-medium text-stone-950 shadow-sm transition hover:bg-stone-50 focus:border-[#1a73e8] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/20"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="h-8 min-w-[112px] rounded-lg bg-stone-950 px-4 text-sm font-medium text-white transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/25 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isCreating ? "Creating..." : "Create project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
