import { redirect } from "next/navigation";
import { UploadForm } from "@/app/upload/upload-form";
import { AppShell } from "@/components/app-shell";
import { SupabaseSetupPanel } from "@/components/supabase-setup-panel";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isDatabaseConfigured, isSupabaseAuthConfigured, isSupabaseStorageConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function UploadPage(): Promise<JSX.Element> {
  if (!isSupabaseAuthConfigured()) {
    return (
      <AppShell active="upload" title="New document" subtitle="Authentication setup required">
        <SupabaseSetupPanel />
      </AppShell>
    );
  }

  if (!isDatabaseConfigured()) {
    return (
      <AppShell active="upload" title="New document" subtitle="Database setup required">
        <SupabaseSetupPanel variant="database" />
      </AppShell>
    );
  }

  if (!isSupabaseStorageConfigured()) {
    return (
      <AppShell active="upload" title="New document" subtitle="Storage setup required">
        <SupabaseSetupPanel variant="storage" />
      </AppShell>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  return (
    <AppShell active="upload" title="New document" subtitle="Upload into the private processing pipeline">
      <main className="mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-4xl flex-col px-4 py-8 text-stone-950 md:px-8">
        <div className="mb-8 border-b border-stone-200 pb-6">
          <p className="text-sm text-stone-500">Document intake</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-stone-950">Upload a business document</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-600">
            Accepted files: PDF, PNG, JPG, JPEG, TIFF, DOCX. Max size: 20MB. The client only helps the user; the server still validates before private storage.
          </p>
        </div>

        <UploadForm />
      </main>
    </AppShell>
  );
}
