import type { AuditAction, Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/server/prisma";
import { logServerError } from "@/lib/server/logger";

export type RecordAuditEventInput = {
  userId: string;
  documentId?: string | null;
  action: AuditAction;
  metadata?: Prisma.InputJsonValue;
};

export async function recordAuditEvent(input: RecordAuditEventInput): Promise<void> {
  try {
    const prisma = getPrisma();

    await prisma.auditEvent.create({
      data: {
        userId: input.userId,
        documentId: input.documentId ?? null,
        action: input.action,
        metadata: input.metadata
      }
    });
  } catch (error) {
    logServerError("Could not record audit event.", error, {
      userId: input.userId,
      documentId: input.documentId,
      action: input.action
    });
  }
}
