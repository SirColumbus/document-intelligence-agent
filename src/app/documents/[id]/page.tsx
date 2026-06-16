import { notFound, redirect } from "next/navigation";
import { AppError } from "@/lib/api-error";
import { getOwnedDocumentDetails } from "@/lib/services/document-service";
import { DocumentDetailClient } from "@/app/documents/[id]/document-detail-client";
import { AppShell } from "@/components/app-shell";
import { SupabaseSetupPanel } from "@/components/supabase-setup-panel";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isDatabaseConfigured, isSupabaseAuthConfigured } from "@/lib/env";

type DocumentDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
};

export const dynamic = "force-dynamic";

export default async function DocumentDetailPage({ params }: DocumentDetailPageProps): Promise<JSX.Element> {
  const { id } = await params;
  if (!isSupabaseAuthConfigured()) {
    return (
      <AppShell active="document" title="Document workspace" subtitle="Authentication setup required">
        <SupabaseSetupPanel />
      </AppShell>
    );
  }

  if (!isDatabaseConfigured()) {
    return (
      <AppShell active="document" title="Document workspace" subtitle="Database setup required">
        <SupabaseSetupPanel variant="database" />
      </AppShell>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  const document = await (async () => {
    try {
      return await getOwnedDocumentDetails(id, user.id);
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") {
        notFound();
      }

      throw error;
    }
  })();

  return (
    <AppShell active="document" title={document.fileName} subtitle="Document workspace">
      <DocumentDetailClient initialDocument={document} />
    </AppShell>
  );
}
