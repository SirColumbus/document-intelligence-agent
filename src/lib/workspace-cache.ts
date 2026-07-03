import { revalidatePath } from "next/cache";
import { logServerError } from "@/lib/server/logger";

function revalidateWorkspacePath(path: string): void {
  try {
    revalidatePath(path, "page");
  } catch (error) {
    logServerError("Workspace cache revalidation failed.", error, { path });
  }
}

export function revalidateWorkspaceViews(documentId?: string): void {
  revalidateWorkspacePath("/dashboard");
  revalidateWorkspacePath("/dashboard/documents");
  revalidateWorkspacePath("/dashboard/pipelines");
  revalidateWorkspacePath("/dashboard/projects");
  revalidateWorkspacePath("/library");

  if (documentId) {
    revalidateWorkspacePath(`/dashboard/documents/${documentId}`);
    revalidateWorkspacePath(`/dashboard/pipelines/${documentId}`);
    revalidateWorkspacePath(`/documents/${documentId}`);
  }
}
