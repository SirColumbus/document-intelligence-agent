import { getPrisma, getPrismaConnectionLimit, normalizePrismaDatabaseUrl } from "@/lib/server/prisma";

type PrismaGlobalForTest = typeof globalThis & {
  prisma?: {
    $disconnect?: () => Promise<void>;
    documentProcessingQueueOutbox?: unknown;
    projectDocument?: unknown;
  };
  prismaDatabaseUrl?: string;
};

const originalDatabaseUrl = process.env.DATABASE_URL;
const prismaGlobal = globalThis as PrismaGlobalForTest;

afterEach(async () => {
  const cachedPrisma = prismaGlobal.prisma;
  delete prismaGlobal.prisma;
  delete prismaGlobal.prismaDatabaseUrl;

  if (typeof cachedPrisma?.$disconnect === "function") {
    await cachedPrisma.$disconnect();
  }

  if (typeof originalDatabaseUrl === "string") {
    process.env.DATABASE_URL = originalDatabaseUrl;
    return;
  }

  delete process.env.DATABASE_URL;
});

test("fails with the app database configuration error before creating a Prisma client", () => {
  delete process.env.DATABASE_URL;

  expect(() => getPrisma()).toThrow("Database access is not configured for this environment.");
});

test("adds a conservative default Prisma connection limit for Postgres URLs", () => {
  const databaseUrl = normalizePrismaDatabaseUrl("postgresql://user:pass@localhost:5432/app?sslmode=require");
  const parsedUrl = new URL(databaseUrl);

  expect(parsedUrl.searchParams.get("sslmode")).toBe("require");
  expect(parsedUrl.searchParams.get("connection_limit")).toBe("1");
  expect(getPrismaConnectionLimit(databaseUrl)).toBe(1);
});

test("keeps an operator-provided Prisma connection limit", () => {
  const databaseUrl = "postgresql://user:pass@localhost:5432/app?connection_limit=3&sslmode=require";

  expect(normalizePrismaDatabaseUrl(databaseUrl)).toBe(databaseUrl);
  expect(getPrismaConnectionLimit(databaseUrl)).toBe(3);
});

test("does not rewrite non-Postgres Prisma URLs", () => {
  const databaseUrl = "file:./dev.db";

  expect(normalizePrismaDatabaseUrl(databaseUrl)).toBe(databaseUrl);
});

test("replaces a cached Prisma client that is missing required generated delegates", () => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";
  const staleDisconnectMock = jest.fn().mockResolvedValue(undefined);
  const stalePrisma = {
    $disconnect: staleDisconnectMock
  };
  prismaGlobal.prisma = stalePrisma;
  prismaGlobal.prismaDatabaseUrl = process.env.DATABASE_URL;

  const prisma = getPrisma();

  expect(prisma).not.toBe(stalePrisma);
  expect("documentProcessingQueueOutbox" in prisma).toBe(true);
  expect("projectDocument" in prisma).toBe(true);
  expect(staleDisconnectMock).toHaveBeenCalledTimes(1);
});
