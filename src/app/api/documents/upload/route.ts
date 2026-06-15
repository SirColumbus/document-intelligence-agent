import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { validateUploadFile } from "@/lib/validation/upload";
import { createDocument, markDocumentFailed } from "@/lib/services/document-service";
import { storePrivateFile } from "@/lib/services/storage-service";
import { badRequest, toApiError, unauthorized } from "@/lib/api-error";
import { logServerError } from "@/lib/server/logger";
import type { ApiSuccessResponse, UploadDocumentResponse } from "@/types/api";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse<ApiSuccessResponse<UploadDocumentResponse> | ReturnType<typeof toApiError>["body"]>> {
  let pendingDocumentId: string | null = null;

  try {
    const { userId } = await auth();
    if (!userId) {
      throw unauthorized();
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw badRequest("A document file is required.");
    }

    validateUploadFile(file);

    const placeholderDocument = await createDocument({
      userId,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      storagePath: "pending"
    });
    pendingDocumentId = placeholderDocument.id;

    const storagePath = await storePrivateFile({
      userId,
      documentId: placeholderDocument.id,
      fileName: file.name,
      file
    });

    const document = await prisma.document.update({
      where: { id: placeholderDocument.id },
      data: { storagePath }
    });

    return NextResponse.json({
      data: {
        documentId: document.id,
        status: document.status
      }
    });
  } catch (error) {
    if (pendingDocumentId) {
      try {
        await markDocumentFailed(pendingDocumentId, "File upload failed. Please try again.");
      } catch (statusError) {
        logServerError("Could not mark failed upload document.", statusError, { documentId: pendingDocumentId });
      }
    }

    logServerError("Document upload failed.", error);
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
