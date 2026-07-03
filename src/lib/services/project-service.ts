import { Prisma } from "@prisma/client";
import type { Project, ProjectDocument } from "@prisma/client";
import { AppError, badRequest, notFound } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import type { ProjectOption, ProjectSummary } from "@/types/api";

const DEFAULT_PROJECT_LIST_TAKE = 100;
const MAX_PROJECT_LIST_TAKE = 100;

const PROJECT_SUMMARY_SELECT = {
  id: true,
  userId: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      projectDocuments: true
    }
  }
} as const satisfies Prisma.ProjectSelect;

type ProjectSummaryRecord = Prisma.ProjectGetPayload<{
  select: typeof PROJECT_SUMMARY_SELECT;
}>;

const PROJECT_OPTION_SELECT = {
  id: true,
  name: true
} as const satisfies Prisma.ProjectSelect;

type ProjectOptionRecord = Prisma.ProjectGetPayload<{
  select: typeof PROJECT_OPTION_SELECT;
}>;

const PROJECT_DOCUMENT_MEMBERSHIP_SELECT = {
  id: true,
  projectId: true,
  documentId: true,
  userId: true,
  addedBy: true,
  createdAt: true,
  updatedAt: true
} as const satisfies Prisma.ProjectDocumentSelect;

type ProjectDocumentMembershipRecord = Prisma.ProjectDocumentGetPayload<{
  select: typeof PROJECT_DOCUMENT_MEMBERSHIP_SELECT;
}>;

export type CreateProjectInput = {
  userId: string;
  name: string;
  description?: string | null;
};

export type UpdateProjectInput = {
  name: string;
  description?: string | null;
};

export type ArchivedProject = Pick<Project, "id" | "userId" | "archivedAt">;
export type ProjectDocumentMembership = Pick<
  ProjectDocument,
  "id" | "projectId" | "documentId" | "userId" | "addedBy" | "createdAt" | "updatedAt"
>;

export type OwnedProjectDocumentMembershipScope = {
  userId: string;
  projectId?: string;
  documentId?: string;
  projectDocumentId?: string;
};

export type AddOwnedDocumentToProjectInput = {
  projectId: string;
  documentId: string;
  userId: string;
  addedBy: string;
};

export type RemoveOwnedDocumentFromProjectInput = {
  projectId: string;
  documentId: string;
  userId: string;
};

export type ProjectListFilters = {
  query?: string;
  sortBy?: ProjectSortFilter;
  skip?: number;
  take?: number;
  includeTotalCount?: boolean;
};

export type ProjectSortFilter = "updated" | "created";

export type ProjectSummaryList = {
  projects: ProjectSummary[];
  totalCount: number;
  hasNextPage: boolean;
  totalCountExact: boolean;
};

function normalizeProjectListTake(value: number | undefined): number {
  if (!Number.isFinite(value) || value === undefined) {
    return DEFAULT_PROJECT_LIST_TAKE;
  }

  return Math.min(Math.max(Math.trunc(value), 1), MAX_PROJECT_LIST_TAKE);
}

function normalizeProjectListSkip(value: number | undefined): number {
  if (!Number.isFinite(value) || value === undefined) {
    return 0;
  }

  return Math.max(Math.trunc(value), 0);
}

function buildProjectListWhere(userId: string, filters: ProjectListFilters = {}): Prisma.ProjectWhereInput {
  const where: Prisma.ProjectWhereInput = {
    userId,
    isImplicit: false,
    archivedAt: null
  };
  const query = filters.query?.trim();

  if (query) {
    where.OR = [
      { id: query },
      {
        name: {
          contains: query,
          mode: "insensitive"
        }
      }
    ];
  }

  return where;
}

function toProjectSummary(project: ProjectSummaryRecord): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    documentCount: project._count.projectDocuments,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString()
  };
}

function toProjectOption(project: ProjectOptionRecord): ProjectOption {
  return {
    id: project.id,
    name: project.name
  };
}

function duplicateProjectDocumentMembershipError(): AppError {
  return new AppError("Document is already in this project.", "CONFLICT", 409);
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function toProjectDocumentMembership(membership: ProjectDocumentMembershipRecord): ProjectDocumentMembership {
  return membership;
}

export function buildOwnedProjectDocumentMembershipWhere(input: OwnedProjectDocumentMembershipScope): Prisma.ProjectDocumentWhereInput {
  const projectWhere: Prisma.ProjectWhereInput = {
    userId: input.userId,
    archivedAt: null
  };
  const where: Prisma.ProjectDocumentWhereInput = {
    userId: input.userId,
    project: projectWhere,
    document: {
      userId: input.userId,
      archivedAt: null
    }
  };

  if (input.projectDocumentId) {
    where.id = input.projectDocumentId;
  }

  if (input.projectId) {
    where.projectId = input.projectId;
  }

  if (input.documentId) {
    where.documentId = input.documentId;
  }

  return where;
}

export async function findOwnedProjectDocumentMembership(
  input: OwnedProjectDocumentMembershipScope
): Promise<ProjectDocumentMembership | null> {
  const prisma = getPrisma();
  const membership = await prisma.projectDocument.findFirst({
    where: buildOwnedProjectDocumentMembershipWhere(input),
    select: PROJECT_DOCUMENT_MEMBERSHIP_SELECT
  });

  return membership ? toProjectDocumentMembership(membership) : null;
}

export async function requireOwnedProjectDocumentMembership(
  input: OwnedProjectDocumentMembershipScope,
  missingError: AppError = notFound("Project document membership")
): Promise<ProjectDocumentMembership> {
  const membership = await findOwnedProjectDocumentMembership(input);
  if (!membership) {
    throw missingError;
  }

  return membership;
}

export async function createProject(input: CreateProjectInput): Promise<ProjectSummary> {
  const prisma = getPrisma();
  const project = await prisma.project.create({
    data: {
      userId: input.userId,
      name: input.name,
      description: input.description ?? null
    },
    select: PROJECT_SUMMARY_SELECT
  });

  return toProjectSummary(project);
}

export async function updateOwnedProject(projectId: string, userId: string, input: UpdateProjectInput): Promise<ProjectSummary> {
  const prisma = getPrisma();
  const project = await getOwnedProject(projectId, userId);
  const updatedProject = await prisma.project.update({
    where: {
      id: project.id
    },
    data: {
      name: input.name,
      description: input.description ?? null
    },
    select: PROJECT_SUMMARY_SELECT
  });

  return toProjectSummary(updatedProject);
}

export async function archiveOwnedProject(projectId: string, userId: string): Promise<ArchivedProject> {
  const prisma = getPrisma();
  const project = await getOwnedProject(projectId, userId);
  return prisma.project.update({
    where: {
      id: project.id
    },
    data: {
      archivedAt: new Date()
    },
    select: {
      id: true,
      userId: true,
      archivedAt: true
    }
  });
}

export async function addOwnedDocumentToProject(input: AddOwnedDocumentToProjectInput): Promise<ProjectDocumentMembership> {
  const prisma = getPrisma();

  try {
    const membership = await prisma.$transaction(async (tx) => {
      const [project, document] = await Promise.all([
        tx.project.findFirst({
          where: {
            id: input.projectId,
            userId: input.userId,
            isImplicit: false,
            archivedAt: null
          },
          select: {
            id: true
          }
        }),
        tx.document.findFirst({
          where: {
            id: input.documentId,
            userId: input.userId,
            archivedAt: null
          },
          select: {
            id: true
          }
        })
      ]);

      if (!project || !document) {
        throw notFound("Project document membership");
      }

      const existingMembership = await tx.projectDocument.findUnique({
        where: {
          projectId_documentId: {
            projectId: project.id,
            documentId: document.id
          }
        },
        select: {
          id: true
        }
      });

      if (existingMembership) {
        throw duplicateProjectDocumentMembershipError();
      }

      return tx.projectDocument.create({
        data: {
          projectId: project.id,
          documentId: document.id,
          userId: input.userId,
          addedBy: input.addedBy
        },
        select: PROJECT_DOCUMENT_MEMBERSHIP_SELECT
      });
    });

    return toProjectDocumentMembership(membership);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw duplicateProjectDocumentMembershipError();
    }

    throw error;
  }
}

export async function removeOwnedDocumentFromProject(input: RemoveOwnedDocumentFromProjectInput): Promise<ProjectDocumentMembership> {
  const prisma = getPrisma();

  const membership = await prisma.$transaction(async (tx) => {
    const [project, document] = await Promise.all([
      tx.project.findFirst({
        where: {
          id: input.projectId,
          userId: input.userId,
          isImplicit: false,
          archivedAt: null
        },
        select: {
          id: true
        }
      }),
      tx.document.findFirst({
        where: {
          id: input.documentId,
          userId: input.userId,
          archivedAt: null
        },
        select: {
          id: true
        }
      })
    ]);

    if (!project || !document) {
      throw notFound("Project document membership");
    }

    const existingMembership = await tx.projectDocument.findFirst({
      where: buildOwnedProjectDocumentMembershipWhere({
        projectId: project.id,
        documentId: document.id,
        userId: input.userId
      }),
      select: PROJECT_DOCUMENT_MEMBERSHIP_SELECT
    });

    if (!existingMembership) {
      throw notFound("Project document membership");
    }

    const deletedMembership = await tx.projectDocument.deleteMany({
      where: buildOwnedProjectDocumentMembershipWhere({
        projectDocumentId: existingMembership.id,
        projectId: project.id,
        documentId: document.id,
        userId: input.userId
      })
    });

    if (deletedMembership.count !== 1) {
      throw notFound("Project document membership");
    }

    return existingMembership;
  });

  return toProjectDocumentMembership(membership);
}

export async function listProjectSummariesForUser(userId: string, filters: ProjectListFilters = {}): Promise<ProjectSummaryList> {
  const prisma = getPrisma();
  const where = buildProjectListWhere(userId, filters);
  const take = normalizeProjectListTake(filters.take);
  const skip = normalizeProjectListSkip(filters.skip);
  const includeTotalCount = filters.includeTotalCount ?? true;
  const orderBy: Prisma.ProjectOrderByWithRelationInput[] =
    filters.sortBy === "created"
      ? [{ createdAt: "desc" }, { updatedAt: "desc" }]
      : [{ updatedAt: "desc" }, { createdAt: "desc" }];

  if (!includeTotalCount) {
    const records = await prisma.project.findMany({
      where,
      select: PROJECT_SUMMARY_SELECT,
      orderBy,
      skip,
      take: take + 1
    });
    const hasNextPage = records.length > take;
    const projects = records.slice(0, take).map(toProjectSummary);

    return {
      projects,
      totalCount: skip + projects.length + (hasNextPage ? 1 : 0),
      hasNextPage,
      totalCountExact: !hasNextPage
    };
  }

  const [projects, totalCount] = await prisma.$transaction([
    prisma.project.findMany({
      where,
      select: PROJECT_SUMMARY_SELECT,
      orderBy,
      skip,
      take
    }),
    prisma.project.count({ where })
  ]);

  return {
    projects: projects.map(toProjectSummary),
    totalCount,
    hasNextPage: skip + projects.length < totalCount,
    totalCountExact: true
  };
}

export async function listProjectOptionsForUser(userId: string): Promise<ProjectOption[]> {
  const prisma = getPrisma();
  const projects = await prisma.project.findMany({
    where: {
      userId,
      isImplicit: false,
      archivedAt: null
    },
    select: PROJECT_OPTION_SELECT,
    orderBy: { name: "asc" },
    take: MAX_PROJECT_LIST_TAKE
  });

  return projects.map(toProjectOption);
}

export async function getOwnedProject(projectId: string, userId: string): Promise<Project> {
  const prisma = getPrisma();
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      userId,
      isImplicit: false,
      archivedAt: null
    }
  });

  if (!project) {
    throw notFound("Project");
  }

  return project;
}

export async function validateOwnedProjectId(projectId: string | null, userId: string): Promise<string | null> {
  if (!projectId) {
    return null;
  }

  try {
    const project = await getOwnedProject(projectId, userId);
    return project.id;
  } catch {
    throw badRequest("Selected project was not found.");
  }
}
