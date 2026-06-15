const REDACTED = "[redacted]";

type LogContext = Record<string, string | number | boolean | null | undefined>;

export function logServerError(message: string, error: unknown, context: LogContext = {}): void {
  const safeContext = Object.fromEntries(
    Object.entries(context).map(([key, value]) => [key, String(value ?? REDACTED)])
  );

  console.error(message, {
    error: error instanceof Error ? error.message : "Unknown error",
    context: safeContext
  });
}
