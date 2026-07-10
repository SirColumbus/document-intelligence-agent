export const TRUSTED_AUTH_USER_ID_HEADER = "x-dia-auth-user-id";
export const TRUSTED_AUTH_USER_EMAIL_HEADER = "x-dia-auth-user-email";
export const TRUSTED_AUTH_USER_NAME_HEADER = "x-dia-auth-user-name";
export const TRUSTED_AUTH_USER_APP_METADATA_HEADER = "x-dia-auth-user-app-metadata";
export const TRUSTED_AUTH_USER_SIGNATURE_HEADER = "x-dia-auth-user-signature";
export const TRUSTED_AUTH_USER_SIGNED_AT_HEADER = "x-dia-auth-user-signed-at";

const TRUSTED_AUTH_SIGNATURE_MAX_AGE_MS = 10_000;

export type TrustedAuthUser = {
  id: string;
  email?: string;
  name?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};

function getTrustedAuthPayload(user: Pick<TrustedAuthUser, "id" | "email" | "name" | "app_metadata">, signedAt: number): string {
  return JSON.stringify([user.id, user.email ?? "", user.name ?? "", user.app_metadata ?? null, signedAt]);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function signatureDigest(signature: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signature)));
}

async function signaturesMatch(expected: string, actual: string): Promise<boolean> {
  const [expectedDigest, actualDigest] = await Promise.all([signatureDigest(expected), signatureDigest(actual)]);
  const crypto = await import("node:crypto");

  return crypto.timingSafeEqual(expectedDigest, actualDigest);
}

function parseSignedAt(signedAt: string): number | null {
  const timestamp = Number(signedAt);
  if (!Number.isSafeInteger(timestamp)) {
    return null;
  }

  return timestamp;
}

function isSignatureFresh(signedAt: number, now = Date.now()): boolean {
  const age = now - signedAt;
  return age >= 0 && age <= TRUSTED_AUTH_SIGNATURE_MAX_AGE_MS;
}

async function importTrustedAuthKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    {
      name: "HMAC",
      hash: "SHA-256"
    },
    false,
    ["sign", "verify"]
  );
}

export async function signTrustedAuthUser(user: Pick<TrustedAuthUser, "id" | "email" | "name" | "app_metadata">, secret: string, signedAt = Date.now()): Promise<string> {
  const key = await importTrustedAuthKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(getTrustedAuthPayload(user, signedAt)));
  return toHex(signature);
}

export async function verifyTrustedAuthUser(
  user: Pick<TrustedAuthUser, "id" | "email" | "name" | "app_metadata">,
  signature: string,
  signedAt: string,
  secret: string
): Promise<boolean> {
  const parsedSignedAt = parseSignedAt(signedAt);
  if (parsedSignedAt === null || !isSignatureFresh(parsedSignedAt)) {
    return false;
  }

  const expected = await signTrustedAuthUser(user, secret, parsedSignedAt);
  return signaturesMatch(expected, signature);
}
