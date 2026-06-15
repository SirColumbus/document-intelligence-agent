import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Toaster } from "sonner";
import { getOptionalClerkPublishableKey } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  title: "Document Intelligence Agent",
  description: "Private document intelligence workflow with extraction, artifacts, and evals."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>): JSX.Element {
  const publishableKey = getOptionalClerkPublishableKey();
  const body = (
    <html lang="en">
      <body>
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );

  if (!publishableKey) {
    return body;
  }

  return (
    <ClerkProvider publishableKey={publishableKey}>
      {body}
    </ClerkProvider>
  );
}
