function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getStringProperty(value: Record<string, unknown>, property: string): string | null {
  const propertyValue = value[property];
  return typeof propertyValue === "string" && propertyValue.trim().length > 0 ? propertyValue : null;
}

function getNumberProperty(value: Record<string, unknown>, property: string): number | null {
  const propertyValue = value[property];
  return typeof propertyValue === "number" && Number.isFinite(propertyValue) ? propertyValue : null;
}

export function isSupabaseAuthUnavailableError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }

  const name = getStringProperty(error, "name");
  if (name === "AuthRetryableFetchError") {
    return true;
  }

  const status = getNumberProperty(error, "status");
  return name === "AuthApiError" && status !== null && status >= 500;
}

function getErrorCause(value: unknown): unknown {
  return isRecord(value) && "cause" in value ? value.cause : null;
}

export function getSupabaseAuthNetworkErrorCode(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }

  return getStringProperty(error, "code") ?? getSupabaseAuthNetworkErrorCode(getErrorCause(error));
}

export function isSupabaseAuthNonRetryableNetworkError(error: unknown): boolean {
  return getSupabaseAuthNetworkErrorCode(error) === "ENOTFOUND";
}
