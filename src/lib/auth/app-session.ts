import type { TrustedAuthUser } from "@/lib/auth/trusted-auth-headers";
import { MAX_APP_AUTH_SESSION_COOKIE_AGE_SECONDS } from "@/lib/auth/session-cookies";

const APP_AUTH_SESSION_CLOCK_SKEW_MS = 5_000;

type AppAuthSessionPayload = {
  id: string;
  email?: string;
  name?: string;
  app_metadata?: Record<string, unknown>;
  expiresAt: number;
};

export type AppAuthSessionUser = Pick<TrustedAuthUser, "id" | "email" | "name" | "app_metadata">;

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeBase64Url(value: string): string | null {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }

    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(value: string): Uint8Array | null {
  if (!/^[a-f0-9]+$/i.test(value) || value.length % 2 !== 0) {
    return null;
  }

  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < value.length; index += 2) {
    bytes[index / 2] = Number.parseInt(value.slice(index, index + 2), 16);
  }

  return bytes;
}

async function importAppSessionKey(secret: string): Promise<CryptoKey> {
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

async function signPayload(payload: string, secret: string): Promise<string> {
  const key = await importAppSessionKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return toHex(signature);
}

function parsePayload(value: unknown): AppAuthSessionPayload | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = value as Partial<AppAuthSessionPayload>;
  const expiresAt = candidate.expiresAt;
  if (typeof candidate.id !== "string" || candidate.id.trim().length === 0 || typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt)) {
    return null;
  }

  return {
    id: candidate.id,
    email: typeof candidate.email === "string" && candidate.email.trim().length > 0 ? candidate.email.trim() : undefined,
    name: typeof candidate.name === "string" && candidate.name.trim().length > 0 ? candidate.name.trim() : undefined,
    app_metadata: candidate.app_metadata && typeof candidate.app_metadata === "object" && !Array.isArray(candidate.app_metadata)
      ? candidate.app_metadata as Record<string, unknown>
      : undefined,
    expiresAt
  };
}

function isPayloadFresh(expiresAt: number, now = Date.now()): boolean {
  const maxExpiresAt = now + MAX_APP_AUTH_SESSION_COOKIE_AGE_SECONDS * 1000 + APP_AUTH_SESSION_CLOCK_SKEW_MS;
  return expiresAt > now && expiresAt <= maxExpiresAt;
}

export async function signAppAuthSession(user: AppAuthSessionUser, secret: string, expiresIn: number): Promise<string> {
  const maxAgeSeconds = Math.min(expiresIn, MAX_APP_AUTH_SESSION_COOKIE_AGE_SECONDS);
  const payload: AppAuthSessionPayload = {
    id: user.id,
    email: user.email,
    name: user.name,
    app_metadata: user.app_metadata,
    expiresAt: Date.now() + maxAgeSeconds * 1000
  };
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const signature = await signPayload(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export async function verifyAppAuthSession(value: string, secret: string): Promise<AppAuthSessionUser | null> {
  const [encodedPayload, signature, extra] = value.split(".");
  if (!encodedPayload || !signature || extra !== undefined) {
    return null;
  }

  const signatureBytes = hexToBytes(signature);
  if (!signatureBytes) {
    return null;
  }

  const key = await importAppSessionKey(secret);
  const signatureBuffer = signatureBytes.buffer.slice(signatureBytes.byteOffset, signatureBytes.byteOffset + signatureBytes.byteLength) as ArrayBuffer;
  const isValid = await crypto.subtle.verify("HMAC", key, signatureBuffer, new TextEncoder().encode(encodedPayload));
  if (!isValid) {
    return null;
  }

  const decodedPayload = decodeBase64Url(encodedPayload);
  if (!decodedPayload) {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(decodedPayload);
  } catch {
    return null;
  }

  const payload = parsePayload(parsedJson);
  if (!payload || !isPayloadFresh(payload.expiresAt)) {
    return null;
  }

  return {
    id: payload.id,
    email: payload.email,
    name: payload.name,
    ...(payload.app_metadata ? { app_metadata: payload.app_metadata } : {})
  };
}
