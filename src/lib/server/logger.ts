import { AppError } from "@/lib/api-error";

const REDACTED = "[redacted]";
const UNEXPECTED_ERROR_MESSAGE = "Unexpected error";
const SENSITIVE_CONTEXT_KEY_PATTERN = /(authorization|cookie|content|document.?text|payload|password|prompt|provider.?payload|raw.?text|secret|session|token|api.?key)/i;

export type LogContext = Record<string, string | number | boolean | null | undefined>;
type SafeErrorDiagnostics = Record<string, string>;

function toSafeContext(context: LogContext): Record<string, string> {
  return Object.fromEntries(
    Object.entries(context).map(([key, value]) => [
      key,
      SENSITIVE_CONTEXT_KEY_PATTERN.test(key) ? REDACTED : String(value ?? REDACTED)
    ])
  );
}

function toSafeErrorMessage(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }

  if (error instanceof Error) {
    return UNEXPECTED_ERROR_MESSAGE;
  }

  return "Unknown error";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getStringProperty(value: Record<string, unknown>, property: string): string | null {
  const propertyValue = value[property];
  return typeof propertyValue === "string" && propertyValue.trim().length > 0 ? propertyValue : null;
}

function toSafeErrorDiagnostics(error: unknown): SafeErrorDiagnostics | undefined {
  if (error instanceof AppError) {
    return undefined;
  }

  if (!isRecord(error)) {
    return undefined;
  }

  const diagnostics: SafeErrorDiagnostics = {};
  const name = getStringProperty(error, "name");
  const code = getStringProperty(error, "code");
  const errorCode = getStringProperty(error, "errorCode");
  const cause = isRecord(error.cause) ? error.cause : null;
  const causeName = cause ? getStringProperty(cause, "name") : null;
  const causeCode = cause ? getStringProperty(cause, "code") : null;
  const causeHostname = cause ? getStringProperty(cause, "hostname") : null;

  if (name && name !== "Error") {
    diagnostics.name = name;
  }

  if (code) {
    diagnostics.code = code;
  }

  if (errorCode && errorCode !== code) {
    diagnostics.errorCode = errorCode;
  }

  if (causeName && causeName !== "Error") {
    diagnostics.causeName = causeName;
  }

  if (causeCode) {
    diagnostics.causeCode = causeCode;
  }

  if (causeHostname) {
    diagnostics.causeHostname = causeHostname;
  }

  return Object.keys(diagnostics).length > 0 ? diagnostics : undefined;
}

export function logServerInfo(message: string, context: LogContext = {}): void {
  console.info(message, {
    context: toSafeContext(context)
  });
}

export function logServerError(message: string, error: unknown, context: LogContext = {}): void {
  const diagnostics = toSafeErrorDiagnostics(error);
  console.error(message, {
    error: toSafeErrorMessage(error),
    context: toSafeContext(context),
    ...(diagnostics ? { diagnostics } : {})
  });
}
