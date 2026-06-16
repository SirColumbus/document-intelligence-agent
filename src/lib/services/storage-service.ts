import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseStorageConfig } from "@/lib/env";
import { AppError } from "@/lib/api-error";

export type StoreFileInput = {
  userId: string;
  documentId: string;
  fileName: string;
  file: File;
};

const UNSAFE_STORAGE_PATH_CHARS = /[^a-zA-Z0-9._-]/g;

function getServiceClient(): SupabaseClient {
  const config = requireSupabaseStorageConfig();
  return createClient(config.url, config.serviceRoleKey, {
    auth: {
      persistSession: false
    }
  });
}

function sanitizeStorageFileName(fileName: string): string {
  const sanitized = fileName.trim().replace(UNSAFE_STORAGE_PATH_CHARS, "_");
  return sanitized.length > 0 ? sanitized : "document";
}

export async function storePrivateFile(input: StoreFileInput): Promise<string> {
  const config = requireSupabaseStorageConfig();
  const storagePath = `${input.userId}/${input.documentId}/${sanitizeStorageFileName(input.fileName)}`;
  const client = getServiceClient();
  const { error } = await client.storage.from(config.bucket).upload(storagePath, input.file, {
    contentType: input.file.type,
    upsert: false
  });

  if (error) {
    throw new AppError("Could not store file. Please try again.", "PROCESSING_FAILED", 500);
  }

  return storagePath;
}

export async function deletePrivateFile(storagePath: string): Promise<void> {
  if (storagePath === "pending") {
    return;
  }

  const config = requireSupabaseStorageConfig();
  const client = getServiceClient();
  const { error } = await client.storage.from(config.bucket).remove([storagePath]);

  if (error) {
    throw new AppError("Could not delete stored file. Please try again.", "PROCESSING_FAILED", 500);
  }
}
