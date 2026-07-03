"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

type DocumentIntentLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

const prefetchedDocumentHrefs = new Set<string>();

export function DocumentIntentLink({ href, onFocus, onPointerDown, onPointerEnter, ...props }: DocumentIntentLinkProps): JSX.Element {
  const router = useRouter();

  function prefetchDocument(): void {
    if (typeof href === "string") {
      if (prefetchedDocumentHrefs.has(href)) {
        return;
      }

      prefetchedDocumentHrefs.add(href);
      router.prefetch(href);
    }
  }

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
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
