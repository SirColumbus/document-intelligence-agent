import { PrismaClient } from "@prisma/client";
import { requireDatabaseUrl } from "@/lib/env";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaDatabaseUrl?: string;
};

export const DEFAULT_PRISMA_CONNECTION_LIMIT = 5;
const REQUIRED_PRISMA_DELEGATE_KEYS = [
  "projectDocument",
  "projectMatrixCell",
  "projectMatrixCellEvidence",
  "documentProcessingQueueOutbox"
] as const satisfies readonly (keyof PrismaClient)[];
const POSTGRES_PROTOCOLS = new Set(["postgres:", "postgresql:"]);

export function normalizePrismaDatabaseUrl(databaseUrl: string): string {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return databaseUrl;
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol) || url.searchParams.has("connection_limit")) {
    return databaseUrl;
  }

  url.searchParams.set("connection_limit", String(DEFAULT_PRISMA_CONNECTION_LIMIT));
  return url.toString();
}

export function getPrismaConnectionLimit(databaseUrl = requireDatabaseUrl()): number {
  let url: URL;
  try {
    url = new URL(normalizePrismaDatabaseUrl(databaseUrl));
  } catch {
    return DEFAULT_PRISMA_CONNECTION_LIMIT;
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol)) {
    return DEFAULT_PRISMA_CONNECTION_LIMIT;
  }

  const connectionLimit = Number.parseInt(url.searchParams.get("connection_limit") ?? "", 10);
  if (!Number.isFinite(connectionLimit) || connectionLimit < 1) {
    return DEFAULT_PRISMA_CONNECTION_LIMIT;
  }

  return connectionLimit;
}

function hasRequiredPrismaDelegates(prisma: PrismaClient): boolean {
  return REQUIRED_PRISMA_DELEGATE_KEYS.every((key) => {
    const delegate = prisma[key];
    return typeof delegate === "object" && delegate !== null;
  });
}

export function getPrisma(): PrismaClient {
  const databaseUrl = normalizePrismaDatabaseUrl(requireDatabaseUrl());
  const cachedPrisma = globalForPrisma.prisma;
  const hasUsableCachedPrisma =
    cachedPrisma !== undefined &&
    globalForPrisma.prismaDatabaseUrl === databaseUrl &&
    hasRequiredPrismaDelegates(cachedPrisma);

  if (!hasUsableCachedPrisma) {
    if (cachedPrisma) {
      void cachedPrisma.$disconnect().catch(() => undefined);
    }

    globalForPrisma.prisma = new PrismaClient({
      datasources: {
        db: {
          url: databaseUrl
        }
      }
    });
    globalForPrisma.prismaDatabaseUrl = databaseUrl;
  }

  const prisma = globalForPrisma.prisma;
  if (prisma === undefined || !hasRequiredPrismaDelegates(prisma)) {
    throw new Error("Generated Prisma Client is out of date. Run `npm run prisma:generate` and restart the dev server.");
  }

  return prisma;
}
