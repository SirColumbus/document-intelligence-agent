import { getPrisma } from "@/lib/server/prisma";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

type FailedStorageCleanupRow = {
  id: string;
  userId: string;
  documentId: string;
  storagePath: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

function parseLimit(argv: readonly string[]): number {
  const limitFlagIndex = argv.findIndex((value) => value === "--limit");
  if (limitFlagIndex === -1) {
    return DEFAULT_LIMIT;
  }

  const rawLimit = argv[limitFlagIndex + 1];
  const parsedLimit = Number.parseInt(rawLimit ?? "", 10);
  if (!Number.isFinite(parsedLimit)) {
    return DEFAULT_LIMIT;
  }

  return Math.min(Math.max(parsedLimit, 1), MAX_LIMIT);
}

async function main(): Promise<void> {
  const limit = parseLimit(process.argv.slice(2));
  const prisma = getPrisma();

  try {
    const tasks = await prisma.storageCleanupTask.findMany({
      where: {
        status: "FAILED"
      },
      select: {
        id: true,
        userId: true,
        documentId: true,
        storagePath: true,
        attempts: true,
        lastError: true,
        createdAt: true,
        updatedAt: true
      },
      orderBy: {
        updatedAt: "desc"
      },
      take: limit
    });

    const failedTasks: FailedStorageCleanupRow[] = tasks.map((task) => ({
      id: task.id,
      userId: task.userId,
      documentId: task.documentId,
      storagePath: task.storagePath,
      attempts: task.attempts,
      lastError: task.lastError,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString()
    }));

    console.log(JSON.stringify({
      status: failedTasks.length > 0 ? "failed-cleanups-found" : "ok",
      count: failedTasks.length,
      limit,
      failedTasks
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("Could not list failed storage cleanup tasks.");
  process.exitCode = 1;
});
