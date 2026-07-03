import { z } from "zod";
import { badRequest } from "@/lib/api-error";
import { MAX_PROJECT_DESCRIPTION_LENGTH, MAX_PROJECT_NAME_LENGTH } from "@/lib/constants";

const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required.").max(MAX_PROJECT_NAME_LENGTH, `Project name must be ${MAX_PROJECT_NAME_LENGTH} characters or fewer.`),
  description: z.string().trim().max(MAX_PROJECT_DESCRIPTION_LENGTH, `Project description must be ${MAX_PROJECT_DESCRIPTION_LENGTH} characters or fewer.`).nullable().optional()
}).strict();

const patchProjectSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("updateProject"),
    name: z.string().trim().min(1, "Project name is required.").max(MAX_PROJECT_NAME_LENGTH, `Project name must be ${MAX_PROJECT_NAME_LENGTH} characters or fewer.`),
    description: z.string().trim().max(MAX_PROJECT_DESCRIPTION_LENGTH, `Project description must be ${MAX_PROJECT_DESCRIPTION_LENGTH} characters or fewer.`).nullable().optional()
  }).strict(),
  z.object({
    action: z.literal("archiveProject")
  }).strict()
]);

const projectDocumentMembershipSchema = z.object({
  documentId: z.string().trim().min(1, "Document id is required.")
}).strict();

export type CreateProjectPayload = {
  name: string;
  description: string | null;
};

export type PatchProjectPayload = z.infer<typeof patchProjectSchema>;

export type ProjectDocumentMembershipPayload = z.infer<typeof projectDocumentMembershipSchema>;

function getProjectDocumentMembershipIssueMessage(issue: z.ZodIssue | undefined): string {
  if (!issue) {
    return "Invalid project document membership request.";
  }

  if (issue.path[0] === "documentId" && issue.code === "invalid_type") {
    return "Document id is required.";
  }

  return issue.message;
}

export function parseCreateProjectPayload(payload: unknown): CreateProjectPayload {
  const result = createProjectSchema.safeParse(payload);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw badRequest(firstIssue?.message ?? "Invalid project request.");
  }

  return {
    name: result.data.name,
    description: result.data.description?.trim() ? result.data.description.trim() : null
  };
}

export function parsePatchProjectPayload(payload: unknown): PatchProjectPayload {
  const result = patchProjectSchema.safeParse(payload);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw badRequest(firstIssue?.message ?? "Invalid project update request.");
  }

  if (result.data.action === "archiveProject") {
    return result.data;
  }

  return {
    action: "updateProject",
    name: result.data.name,
    description: result.data.description?.trim() ? result.data.description.trim() : null
  };
}

export function parseProjectDocumentMembershipPayload(payload: unknown): ProjectDocumentMembershipPayload {
  const result = projectDocumentMembershipSchema.safeParse(payload);
  if (!result.success) {
    throw badRequest(getProjectDocumentMembershipIssueMessage(result.error.issues[0]));
  }

  return {
    documentId: result.data.documentId
  };
}
