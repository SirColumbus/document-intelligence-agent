const TRANSIENT_PRISMA_ERROR_CODES = new Set([
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2024",
  "P2037"
]);

const TRANSIENT_PRISMA_ERROR_MESSAGES = [
  "Can't reach database server",
  "Timed out fetching a new connection",
  "max clients reached",
  "EMAXCONNSESSION",
  "Error opening a TLS connection",
  "Connection terminated",
  "Connection refused",
  "Connection closed"
];

const DEFAULT_DATABASE_RETRY_ATTEMPTS = 2;
const DEFAULT_DATABASE_RETRY_DELAY_MS = 150;

type RetryOptions = {
  attempts?: number;
  delayMs?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getStringProperty(value: Record<string, unknown>, property: string): string | null {
  const propertyValue = value[property];
  return typeof propertyValue === "string" && propertyValue.trim().length > 0 ? propertyValue : null;
}

function getErrorCode(error: Record<string, unknown>): string | null {
  return getStringProperty(error, "code") ?? getStringProperty(error, "errorCode");
}

function isTransientPrismaClientError(error: Record<string, unknown>): boolean {
  const name = getStringProperty(error, "name");
  if (!name?.startsWith("PrismaClient")) {
    return false;
  }

  const message = getStringProperty(error, "message");
  if (!message) {
    return false;
  }

  return TRANSIENT_PRISMA_ERROR_MESSAGES.some((transientMessage) => message.includes(transientMessage));
}

export function isTransientDatabaseError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }

  const code = getErrorCode(error);
  if (code && TRANSIENT_PRISMA_ERROR_CODES.has(code)) {
    return true;
  }

  return isTransientPrismaClientError(error);
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

export async function withTransientDatabaseRetry<TResult>(
  operation: () => Promise<TResult>,
  options: RetryOptions = {}
): Promise<TResult> {
  const attempts = Math.max(1, Math.trunc(options.attempts ?? DEFAULT_DATABASE_RETRY_ATTEMPTS));
  const delayMs = Math.max(0, Math.trunc(options.delayMs ?? DEFAULT_DATABASE_RETRY_DELAY_MS));

  let attempt = 0;
  while (attempt < attempts) {
    try {
      return await operation();
    } catch (error) {
      attempt += 1;
      if (attempt >= attempts || !isTransientDatabaseError(error)) {
        throw error;
      }

      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }

  return operation();
}
