import type { Metadata } from "next";
import { Toaster } from "sonner";
import { SupabaseSessionSync } from "@/components/auth/supabase-session-sync";
import { getOptionalSupabasePublicConfig } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: "Document Intelligence Agent",
  description:
    "Private document intelligence for finance, legal, and professional-services teams with cited workflows, reviewable matrices, artifacts, and quality evals."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>): JSX.Element {
  const supabaseConfig = getOptionalSupabasePublicConfig();

  return (
    <html lang="en">
      <body>
        {supabaseConfig ? <SupabaseSessionSync config={supabaseConfig} /> : null}
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
