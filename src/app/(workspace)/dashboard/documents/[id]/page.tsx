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

export default async function DocumentDetailPage({ params }: DocumentDetailPageProps): Promise<JSX.Element> {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  const document = await (async () => {
    try {
      return await getOwnedDocumentWorkspaceShell(id, user.id);
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") {
        notFound();
      }

      throw error;
    }
  })();

  return <DocumentDetailClient initialDocument={document} initialQueueHealth={getQueueHealthStatus()} />;
}
