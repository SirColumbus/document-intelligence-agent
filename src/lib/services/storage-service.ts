import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseStorageConfig } from "@/lib/env";
import { AppError } from "@/lib/api-error";

export const FILE_UPLOAD_FAILURE_REASON = "File upload failed. Please try again.";
export const FILE_DOWNLOAD_FAILURE_REASON = "Could not access the stored document for processing.";

export type StoreFileInput = {
  userId: string;
  documentId: string;
  fileName: string;
  file: File;
};

const UNSAFE_STORAGE_PATH_CHARS = /[^a-zA-Z0-9._-]/g;
const PRIVATE_BUCKET_ASSERTION_CACHE_TTL_MS = 60_000;

type PrivateBucketAssertionCacheEntry =
  | {
      status: "pending";
      promise: Promise<void>;
    }
  | {
      status: "verified";
      verifiedAtMs: number;
    };

const privateBucketAssertionCache = new Map<string, PrivateBucketAssertionCacheEntry>();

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

function getPrivateBucketAssertionCacheKey(url: string, bucket: string): string {
  return `${url}:${bucket}`;
}

function clearPrivateBucketAssertionCacheEntry(url: string, bucket: string): void {
  privateBucketAssertionCache.delete(getPrivateBucketAssertionCacheKey(url, bucket));
}

async function assertPrivateBucket(client: SupabaseClient, bucket: string, failureReason: string): Promise<void> {
  const { data, error } = await client.storage.getBucket(bucket);

  if (error || !data || data.public !== false) {
    throw new AppError(failureReason, "PROCESSING_FAILED", 500);
  }
}

async function assertPrivateBucketCached(client: SupabaseClient, url: string, bucket: string, failureReason: string): Promise<void> {
  const cacheKey = getPrivateBucketAssertionCacheKey(url, bucket);
  const cached = privateBucketAssertionCache.get(cacheKey);

  if (cached?.status === "verified" && Date.now() - cached.verifiedAtMs < PRIVATE_BUCKET_ASSERTION_CACHE_TTL_MS) {
    return;
  }

  if (cached?.status === "pending") {
    return cached.promise;
  }

  const promise = assertPrivateBucket(client, bucket, failureReason)
    .then(() => {
      privateBucketAssertionCache.set(cacheKey, {
        status: "verified",
        verifiedAtMs: Date.now()
      });
    })
    .catch((error: unknown) => {
      privateBucketAssertionCache.delete(cacheKey);
      throw error;
    });

  privateBucketAssertionCache.set(cacheKey, {
    status: "pending",
    promise
  });

  return promise;
}

export function clearPrivateBucketAssertionCacheForTests(): void {
  privateBucketAssertionCache.clear();
}

export async function storePrivateFile(input: StoreFileInput): Promise<string> {
  try {
    const config = requireSupabaseStorageConfig();
    const storagePath = `${input.userId}/${input.documentId}/${sanitizeStorageFileName(input.fileName)}`;
    const client = getServiceClient();
    await assertPrivateBucketCached(client, config.url, config.bucket, FILE_UPLOAD_FAILURE_REASON);

    const { error } = await client.storage.from(config.bucket).upload(storagePath, input.file, {
      contentType: input.file.type,
      upsert: false
    }).catch((uploadError: unknown) => {
      clearPrivateBucketAssertionCacheEntry(config.url, config.bucket);
      throw uploadError;
    });

    if (error) {
      clearPrivateBucketAssertionCacheEntry(config.url, config.bucket);
      throw new AppError(FILE_UPLOAD_FAILURE_REASON, "PROCESSING_FAILED", 500);
    }

    return storagePath;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    throw new AppError(FILE_UPLOAD_FAILURE_REASON, "PROCESSING_FAILED", 500);
  }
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

export async function downloadPrivateFile(storagePath: string): Promise<Buffer> {
  try {
    const config = requireSupabaseStorageConfig();
    const client = getServiceClient();
    await assertPrivateBucketCached(client, config.url, config.bucket, FILE_DOWNLOAD_FAILURE_REASON);

    const { data, error } = await client.storage.from(config.bucket).download(storagePath);

    if (error || !data) {
      throw new AppError(FILE_DOWNLOAD_FAILURE_REASON, "PROCESSING_FAILED", 500);
    }

    return Buffer.from(await data.arrayBuffer());
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    throw new AppError(FILE_DOWNLOAD_FAILURE_REASON, "PROCESSING_FAILED", 500);
  }
}
