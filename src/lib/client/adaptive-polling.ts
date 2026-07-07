"use client";

import { useEffect, useRef } from "react";

type AdaptivePollingOptions = {
  enabled: boolean;
  baseIntervalMs: number;
  maxIntervalMs: number;
  resetKey?: string | number | null;
  poll: (options: { signal: AbortSignal }) => Promise<void>;
  onError?: (error: unknown) => void;
};

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function getBackoffDelay(baseIntervalMs: number, maxIntervalMs: number, completedPollCount: number): number {
  const backoffMultiplier = Math.max(1, 2 ** completedPollCount);
  return Math.min(maxIntervalMs, baseIntervalMs * backoffMultiplier);
}

function isPageVisible(): boolean {
  return typeof globalThis.document === "undefined" || globalThis.document.visibilityState !== "hidden";
}

export function useAdaptivePolling({
  enabled,
  baseIntervalMs,
  maxIntervalMs,
  resetKey = null,
  poll,
  onError
}: AdaptivePollingOptions): void {
  const pollRef = useRef(poll);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    pollRef.current = poll;
  }, [poll]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return undefined;
    }

    let cancelled = false;
    let completedPollCount = 0;
    let timeoutId: number | null = null;
    let activeController: AbortController | null = null;

    const clearScheduledPoll = (): void => {
      if (timeoutId === null) {
        return;
      }

      window.clearTimeout(timeoutId);
      timeoutId = null;
    };

    const schedulePoll = (delayMs: number): void => {
      clearScheduledPoll();
      timeoutId = window.setTimeout(runPoll, delayMs);
    };

    const scheduleNextPoll = (): void => {
      if (cancelled || !isPageVisible()) {
        return;
      }

      schedulePoll(getBackoffDelay(baseIntervalMs, maxIntervalMs, completedPollCount));
    };

    const handleVisibilityChange = (): void => {
      clearScheduledPoll();

      if (!isPageVisible()) {
        activeController?.abort();
        return;
      }

      completedPollCount = 0;
      if (activeController === null) {
        schedulePoll(0);
      }
    };

    function runPoll(): void {
      clearScheduledPoll();

      if (cancelled || !isPageVisible() || activeController !== null) {
        return;
      }

      const abortController = new AbortController();
      activeController = abortController;

      void pollRef.current({ signal: abortController.signal })
        .catch((error: unknown) => {
          if (isAbortError(error)) {
            return;
          }

          onErrorRef.current?.(error);
        })
        .finally(() => {
          if (activeController === abortController) {
            activeController = null;
          }

          if (cancelled) {
            return;
          }

          if (!abortController.signal.aborted) {
            completedPollCount += 1;
          }
          scheduleNextPoll();
        });
    }

    scheduleNextPoll();
    globalThis.document?.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      clearScheduledPoll();
      activeController?.abort();
      globalThis.document?.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [baseIntervalMs, enabled, maxIntervalMs, resetKey]);
}
