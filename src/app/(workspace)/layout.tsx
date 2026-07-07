import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { SupabaseSetupPanel } from "@/components/supabase-setup-panel";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { isDatabaseConfigured, isSupabaseAuthConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>): Promise<JSX.Element> {
  if (!isSupabaseAuthConfigured()) {
    return (
      <AppShell active="home" title="Workspace" subtitle="Authentication setup required">
        <SupabaseSetupPanel />
      </AppShell>
    );
  }

  if (!isDatabaseConfigured()) {
    return (
      <AppShell active="home" title="Workspace" subtitle="Database setup required">
        <SupabaseSetupPanel variant="database" />
      </AppShell>
    );
  }

  const user = await getCurrentUser();

  if (!user) {
    redirect("/auth?mode=login");
  }

  return (
    <AppShell active="home" title="Workspace" user={user}>
      {children}
    </AppShell>
  );
}
