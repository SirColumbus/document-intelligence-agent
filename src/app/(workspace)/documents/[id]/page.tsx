import { redirect } from "next/navigation";

type DocumentRedirectPageProps = {
  params: Promise<{
    id: string;
  }>;
};

export default async function DocumentRedirectPage({ params }: DocumentRedirectPageProps): Promise<never> {
  const { id } = await params;
  redirect(`/dashboard/documents/${encodeURIComponent(id)}`);
}
