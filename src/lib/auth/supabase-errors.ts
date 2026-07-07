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
