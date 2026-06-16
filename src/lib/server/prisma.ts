import { PrismaClient } from "@prisma/client";
import { requireDatabaseUrl } from "@/lib/env";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaDatabaseUrl?: string;
};

export function getPrisma(): PrismaClient {
  const databaseUrl = requireDatabaseUrl();

  if (!globalForPrisma.prisma || globalForPrisma.prismaDatabaseUrl !== databaseUrl) {
    globalForPrisma.prisma = new PrismaClient({
      datasources: {
        db: {
          url: databaseUrl
        }
      }
    });
    globalForPrisma.prismaDatabaseUrl = databaseUrl;
  }

  return globalForPrisma.prisma;
}
