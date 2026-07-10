"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

type DocumentIntentLinkProps = ComponentProps<typeof Link>;

const DOCUMENT_PREFETCH_DEDUPE_MS = 60_000;

const prefetchedDocumentHrefs = new Map<string, number>();

export function clearDocumentIntentPrefetchCache(): void {
  prefetchedDocumentHrefs.clear();
}

export function prefetchDocumentHref(href: string, prefetch: (href: string) => void): void {
  const now = Date.now();
  const lastPrefetchedAt = prefetchedDocumentHrefs.get(href);

  if (lastPrefetchedAt !== undefined && now - lastPrefetchedAt < DOCUMENT_PREFETCH_DEDUPE_MS) {
    return;
  }

  prefetchedDocumentHrefs.set(href, now);
  prefetch(href);
}

export function DocumentIntentLink({
  href,
  onFocus,
  onPointerDown,
  onPointerEnter,
  prefetch = true,
  ...props
}: DocumentIntentLinkProps): JSX.Element {
  const router = useRouter();

  function prefetchDocument(): void {
    if (typeof href === "string") {
      prefetchDocumentHref(href, (target) => router.prefetch(target));
    }
  }

  return (
    <Link
      {...props}
      href={href}
      prefetch={prefetch}
      onFocus={(event) => {
        prefetchDocument();
        onFocus?.(event);
      }}
      onPointerEnter={(event) => {
        prefetchDocument();
        onPointerEnter?.(event);
      }}
      onPointerDown={(event) => {
        prefetchDocument();
        onPointerDown?.(event);
      }}
    />
  );
}
