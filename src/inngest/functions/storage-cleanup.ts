import { inngest } from "@/inngest/client";
import { storageCleanupFunctionRegistration } from "@/inngest/registry";
import { processPendingStorageCleanupTasks } from "@/lib/services/storage-cleanup-service";

export const storageCleanupFunction = inngest.createFunction(
  { id: storageCleanupFunctionRegistration.id },
  { cron: storageCleanupFunctionRegistration.trigger.schedule },
  async () => processPendingStorageCleanupTasks()
);
