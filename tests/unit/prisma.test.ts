import { getPrisma } from "@/lib/server/prisma";

const originalDatabaseUrl = process.env.DATABASE_URL;

afterEach(() => {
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
