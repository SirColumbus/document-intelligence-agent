import { notFound, redirect } from "next/navigation";
import { DocumentDetailClient } from "@/app/(workspace)/documents/[id]/document-detail-client";
import { AppError } from "@/lib/api-error";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { getOwnedDocumentWorkspaceShell } from "@/lib/services/document-service";
import { getQueueHealthStatus } from "@/lib/services/processing/queue-health-service";

type DocumentDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
};

export const unstable_dynamicStaleTime = 300;

export default async function DocumentDetailPage({ params }: DocumentDetailPageProps): Promise<JSX.Element> {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  if (!user) {
    redirect("/auth?mode=login");
  }

  const document = await (async () => {
    try {
      return await getOwnedDocumentWorkspaceShell(id, user.id, {
        allowIndexedChunkCountFallback: false
      });
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") {
        notFound();
      }

      throw error;
    }
  })();

  return <DocumentDetailClient initialDocument={document} initialQueueHealth={getQueueHealthStatus()} />;
}
