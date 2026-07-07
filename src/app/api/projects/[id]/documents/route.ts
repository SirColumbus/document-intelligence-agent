import { NextResponse } from "next/server";
import { badRequest, toApiError } from "@/lib/api-error";
import { requireCurrentUser } from "@/lib/auth/supabase-server";
import { requireDatabaseUrl } from "@/lib/env";
import { logServerError } from "@/lib/server/logger";
import { listProjectDocumentSummariesForUser, type ProjectDocumentSummaryList } from "@/lib/services/document-service";
import { addOwnedDocumentToProject, removeOwnedDocumentFromProject } from "@/lib/services/project-service";
import { parseProjectDocumentMembershipPayload, type ProjectDocumentMembershipPayload } from "@/lib/validation/project";
import { revalidateWorkspaceViews } from "@/lib/workspace-cache";
import type { AddProjectDocumentResponse, ApiSuccessResponse, RemoveProjectDocumentResponse } from "@/types/api";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

async function parseProjectDocumentMembershipRequest(request: Request): Promise<ProjectDocumentMembershipPayload> {
  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    throw badRequest("Project document membership request body must be valid JSON.");
  }

  return parseProjectDocumentMembershipPayload(payload);
}

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<ProjectDocumentSummaryList> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const documentList = await listProjectDocumentSummariesForUser(user.id, id, {
      includeTotalCount: true,
      take: 100
    });

    return NextResponse.json({
      data: documentList
    });
  } catch (error) {
    logServerError("Project document list failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}

export async function POST(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<AddProjectDocumentResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const payload = await parseProjectDocumentMembershipRequest(request);
    const membership = await addOwnedDocumentToProject({
      projectId: id,
      documentId: payload.documentId,
      userId: user.id,
      addedBy: user.id
    });

    revalidateWorkspaceViews(membership.documentId);

    return NextResponse.json({
      data: {
        membershipId: membership.id,
        projectId: membership.projectId,
        documentId: membership.documentId,
        added: true,
        createdAt: membership.createdAt.toISOString()
      }
    });
  } catch (error) {
    logServerError("Project document membership add failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}

export async function DELETE(
  request: Request,
  context: RouteContext
): Promise<NextResponse<ApiSuccessResponse<RemoveProjectDocumentResponse> | ReturnType<typeof toApiError>["body"]>> {
  const { id } = await context.params;

  try {
    requireDatabaseUrl();

    const user = await requireCurrentUser();
    const payload = await parseProjectDocumentMembershipRequest(request);
    const membership = await removeOwnedDocumentFromProject({
      projectId: id,
      documentId: payload.documentId,
      userId: user.id
    });

    revalidateWorkspaceViews(membership.documentId);

    return NextResponse.json({
      data: {
        membershipId: membership.id,
        projectId: membership.projectId,
        documentId: membership.documentId,
        removed: true
      }
    });
  } catch (error) {
    logServerError("Project document membership remove failed.", error, { projectId: id });
    const apiError = toApiError(error);
    return NextResponse.json(apiError.body, { status: apiError.status });
  }
}
