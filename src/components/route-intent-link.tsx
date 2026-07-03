"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

type RouteIntentLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

const prefetchedRouteHrefs = new Set<string>();

export function clearRouteIntentPrefetchCache(): void {
  prefetchedRouteHrefs.clear();
}

export function prefetchRouteHref(href: string, prefetch: (href: string) => void): void {
  if (prefetchedRouteHrefs.has(href)) {
    return;
  }

  prefetchedRouteHrefs.add(href);
  prefetch(href);
}

export function RouteIntentLink({
  href,
  onFocus,
  onPointerDown,
  onPointerEnter,
  ...props
}: RouteIntentLinkProps): JSX.Element {
  const router = useRouter();

  function prefetchRoute(): void {
    if (typeof href !== "string") {
      return;
    }

    prefetchRouteHref(href, (target) => router.prefetch(target));
  }

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onFocus={(event) => {
        prefetchRoute();
        onFocus?.(event);
      }}
      onPointerEnter={(event) => {
        prefetchRoute();
        onPointerEnter?.(event);
      }}
      onPointerDown={(event) => {
        prefetchRoute();
        onPointerDown?.(event);
      }}
    />
  );
}
