"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

type RouteIntentLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

const ROUTE_PREFETCH_DEDUPE_MS = 60_000;

const prefetchedRouteHrefs = new Map<string, number>();

export function clearRouteIntentPrefetchCache(): void {
  prefetchedRouteHrefs.clear();
}

export function prefetchRouteHref(href: string, prefetch: (href: string) => void): void {
  const now = Date.now();
  const lastPrefetchedAt = prefetchedRouteHrefs.get(href);

  if (lastPrefetchedAt !== undefined && now - lastPrefetchedAt < ROUTE_PREFETCH_DEDUPE_MS) {
    return;
  }

  prefetchedRouteHrefs.set(href, now);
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
