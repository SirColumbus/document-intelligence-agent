import { z } from "zod";

const sessionSyncResponseSchema = z.object({
  ok: z.literal(true)
});

type SessionSyncPayload = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

export async function syncSupabaseSession(accessToken: string, refreshToken: string, expiresIn: number): Promise<void> {
  const payload: SessionSyncPayload = {
    accessToken,
    refreshToken,
    expiresIn
  };

  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    credentials: "same-origin",
    body: JSON.stringify(payload)
  });

  const responsePayload: unknown = await response.json().catch(() => null);
  if (!response.ok || !sessionSyncResponseSchema.safeParse(responsePayload).success) {
    throw new Error("Could not start your secure session. Please try again.");
  }
}

export async function clearSupabaseSession(): Promise<void> {
  await fetch("/api/auth/session", {
    method: "DELETE",
    credentials: "same-origin"
  });
}
