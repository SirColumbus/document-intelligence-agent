import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/api-error";

export type StoreFileInput = {
  userId: string;
  documentId: string;
  fileName: string;
  file: File;
};

function getServiceClient(): SupabaseClient {
  const env = getEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false
    }
  });
}

export async function storePrivateFile(input: StoreFileInput): Promise<string> {
  const env = getEnv();
  const storagePath = `${input.userId}/${input.documentId}/${input.fileName}`;
  const client = getServiceClient();
  const { error } = await client.storage.from(env.SUPABASE_STORAGE_BUCKET).upload(storagePath, input.file, {
    contentType: input.file.type,
    upsert: false
  });

  if (error) {
    throw new AppError("Could not store file. Please try again.", "PROCESSING_FAILED", 500);
  }

  return storagePath;
}
