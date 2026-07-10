"use client";

import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { prefetchDocumentHref } from "@/components/document-intent-link";

const DEFAULT_PREFETCH_LIMIT = 6;
const DEFAULT_PREFETCH_DELAY_MS = 300;
const DEFAULT_PREFETCH_INTERVAL_MS = 120;

type DocumentRoutePrefetcherProps = {
  delayMs?: number;
  hrefs: readonly string[];
  intervalMs?: number;
  limit?: number;
};

function uniqueLimitedHrefs(hrefs: readonly string[], limit: number): string[] {
  const maxCount = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : DEFAULT_PREFETCH_LIMIT;
  const uniqueHrefs: string[] = [];
  const seenHrefs = new Set<string>();

  for (const href of hrefs) {
    if (uniqueHrefs.length >= maxCount) {
      break;
    }

    if (seenHrefs.has(href)) {
      continue;
    }

    seenHrefs.add(href);
    uniqueHrefs.push(href);
  }

  return uniqueHrefs;
}

export function DocumentRoutePrefetcher({
  delayMs = DEFAULT_PREFETCH_DELAY_MS,
  hrefs,
  intervalMs = DEFAULT_PREFETCH_INTERVAL_MS,
  limit = DEFAULT_PREFETCH_LIMIT
}: DocumentRoutePrefetcherProps): null {
  const router = useRouter();
  const documentHrefs = useMemo(() => uniqueLimitedHrefs(hrefs, limit), [hrefs, limit]);

  useEffect(() => {
    if (documentHrefs.length === 0) {
      return;
    }

    let cancelled = false;
    const timers: number[] = [];
    const safeDelayMs = Math.max(0, delayMs);
    const safeIntervalMs = Math.max(0, intervalMs);

    function schedule(callback: () => void, timeoutMs: number): void {
      timers.push(window.setTimeout(callback, timeoutMs));
    }

    schedule(() => {
      if (cancelled) {
        return;
      }

      documentHrefs.forEach((href, index) => {
        schedule(() => {
          if (!cancelled) {
            prefetchDocumentHref(href, (target) => router.prefetch(target));
          }
        }, index * safeIntervalMs);
      });
    }, safeDelayMs);

    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [delayMs, documentHrefs, intervalMs, router]);

  return null;
}
