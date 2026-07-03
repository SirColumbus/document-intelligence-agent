import { redirect } from "next/navigation";

type LibraryRedirectPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function buildDocumentsRedirect(searchParams: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(searchParams)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        params.append(key, item);
      }
      continue;
    }

    if (typeof value === "string") {
      params.set(key, value);
    }
  }

  const search = params.toString();
  return search.length > 0 ? `/dashboard/documents?${search}` : "/dashboard/documents";
}

export default async function LibraryRedirectPage({ searchParams }: LibraryRedirectPageProps): Promise<never> {
  redirect(buildDocumentsRedirect(await searchParams));
}
