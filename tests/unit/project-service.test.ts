import { AppError } from "@/lib/api-error";
import { getPrisma } from "@/lib/server/prisma";
import {
  addOwnedDocumentToProject,
  listProjectSummariesForUser,
  removeOwnedDocumentFromProject
} from "@/lib/services/project-service";
import { Prisma } from "@prisma/client";

jest.mock("@/lib/server/prisma", () => ({
  getPrisma: jest.fn()
}));

const getPrismaMock = getPrisma as jest.MockedFunction<typeof getPrisma>;

type ProjectDocumentTransactionMock = {
  project: {
    findFirst: jest.Mock;
  };
  document: {
    findFirst: jest.Mock;
    delete?: jest.Mock;
    deleteMany?: jest.Mock;
  };
  projectDocument: {
    findUnique?: jest.Mock;
    findFirst?: jest.Mock;
    create?: jest.Mock;
    deleteMany?: jest.Mock;
  };
  storageCleanupTask?: {
    create: jest.Mock;
  };
};

function mockProjectDocumentTransaction(tx: ProjectDocumentTransactionMock): jest.Mock {
  const transactionMock = jest.fn(async (callback: (transaction: ProjectDocumentTransactionMock) => Promise<unknown>) => callback(tx));

  getPrismaMock.mockReturnValue({
    $transaction: transactionMock
  } as unknown as ReturnType<typeof getPrisma>);

  return transactionMock;
}

beforeEach(() => {
  getPrismaMock.mockReset();
});

describe("projectService", () => {
  describe("addOwnedDocumentToProject", () => {
    it("creates project document membership only after project and document ownership checks", async () => {
      const projectFindFirstMock = jest.fn().mockResolvedValue({ id: "project_123" });
      const documentFindFirstMock = jest.fn().mockResolvedValue({ id: "doc_123" });
      const projectDocumentFindUniqueMock = jest.fn().mockResolvedValue(null);
      const projectDocumentCreateMock = jest.fn().mockResolvedValue({
        id: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        userId: "user_123",
        addedBy: "user_123",
        createdAt: new Date("2026-06-29T12:00:00.000Z"),
        updatedAt: new Date("2026-06-29T12:00:00.000Z")
      });
      const transactionMock = mockProjectDocumentTransaction({
        project: { findFirst: projectFindFirstMock },
        document: { findFirst: documentFindFirstMock },
        projectDocument: {
          findUnique: projectDocumentFindUniqueMock,
          create: projectDocumentCreateMock
        }
      });

      await expect(
        addOwnedDocumentToProject({
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          addedBy: "user_123"
        })
      ).resolves.toMatchObject({
        id: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        userId: "user_123",
        addedBy: "user_123"
      });

      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(projectFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "project_123",
          userId: "user_123",
          isImplicit: false,
          archivedAt: null
        },
        select: {
          id: true
        }
      });
      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        },
        select: {
          id: true
        }
      });
      expect(projectDocumentFindUniqueMock).toHaveBeenCalledWith({
        where: {
          projectId_documentId: {
            projectId: "project_123",
            documentId: "doc_123"
          }
        },
        select: {
          id: true
        }
      });
      expect(projectDocumentCreateMock).toHaveBeenCalledWith({
        data: {
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          addedBy: "user_123"
        },
        select: {
          id: true,
          projectId: true,
          documentId: true,
          userId: true,
          addedBy: true,
          createdAt: true,
          updatedAt: true
        }
      });
    });

    it("does not create membership when the project or document is not owned by the user", async () => {
      const projectDocumentCreateMock = jest.fn();
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
        },
        document: {
          findFirst: jest.fn().mockResolvedValue(null)
        },
        projectDocument: {
          findUnique: jest.fn(),
          create: projectDocumentCreateMock
        }
      });

      await expect(
        addOwnedDocumentToProject({
          projectId: "project_123",
          documentId: "doc_456",
          userId: "user_123",
          addedBy: "user_123"
        })
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404
      } satisfies Partial<AppError>);

      expect(projectDocumentCreateMock).not.toHaveBeenCalled();
    });

    it("does not create membership when the project is not owned by the user", async () => {
      const projectDocumentCreateMock = jest.fn();
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue(null)
        },
        document: {
          findFirst: jest.fn().mockResolvedValue({ id: "doc_123" })
        },
        projectDocument: {
          findUnique: jest.fn(),
          create: projectDocumentCreateMock
        }
      });

      await expect(
        addOwnedDocumentToProject({
          projectId: "project_456",
          documentId: "doc_123",
          userId: "user_123",
          addedBy: "user_123"
        })
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404
      } satisfies Partial<AppError>);

      expect(projectDocumentCreateMock).not.toHaveBeenCalled();
    });

    it("prevents duplicate membership for the same project and document", async () => {
      const projectDocumentCreateMock = jest.fn();
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
        },
        document: {
          findFirst: jest.fn().mockResolvedValue({ id: "doc_123" })
        },
        projectDocument: {
          findUnique: jest.fn().mockResolvedValue({ id: "membership_123" }),
          create: projectDocumentCreateMock
        }
      });

      await expect(
        addOwnedDocumentToProject({
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          addedBy: "user_123"
        })
      ).rejects.toMatchObject({
        code: "CONFLICT",
        status: 409
      } satisfies Partial<AppError>);

      expect(projectDocumentCreateMock).not.toHaveBeenCalled();
    });

    it("returns a controlled conflict when a concurrent add hits the membership unique constraint", async () => {
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
        },
        document: {
          findFirst: jest.fn().mockResolvedValue({ id: "doc_123" })
        },
        projectDocument: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
            code: "P2002",
            clientVersion: "test",
            meta: {
              target: ["projectId", "documentId"]
            }
          }))
        }
      });

      await expect(
        addOwnedDocumentToProject({
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          addedBy: "user_123"
        })
      ).rejects.toMatchObject({
        code: "CONFLICT",
        status: 409
      } satisfies Partial<AppError>);
    });
  });

  describe("removeOwnedDocumentFromProject", () => {
    it("deletes only the owned project document membership", async () => {
      const projectFindFirstMock = jest.fn().mockResolvedValue({ id: "project_123" });
      const documentFindFirstMock = jest.fn().mockResolvedValue({ id: "doc_123" });
      const documentDeleteMock = jest.fn();
      const documentDeleteManyMock = jest.fn();
      const storageCleanupTaskCreateMock = jest.fn();
      const projectDocumentFindFirstMock = jest.fn().mockResolvedValue({
        id: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        userId: "user_123",
        addedBy: "user_123",
        createdAt: new Date("2026-06-29T12:00:00.000Z"),
        updatedAt: new Date("2026-06-29T12:00:00.000Z")
      });
      const projectDocumentDeleteManyMock = jest.fn().mockResolvedValue({ count: 1 });
      const transactionMock = mockProjectDocumentTransaction({
        project: { findFirst: projectFindFirstMock },
        document: {
          findFirst: documentFindFirstMock,
          delete: documentDeleteMock,
          deleteMany: documentDeleteManyMock
        },
        projectDocument: {
          findFirst: projectDocumentFindFirstMock,
          deleteMany: projectDocumentDeleteManyMock
        },
        storageCleanupTask: {
          create: storageCleanupTaskCreateMock
        }
      });

      await expect(
        removeOwnedDocumentFromProject({
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123"
        })
      ).resolves.toMatchObject({
        id: "membership_123",
        projectId: "project_123",
        documentId: "doc_123",
        userId: "user_123"
      });

      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(projectFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "project_123",
          userId: "user_123",
          isImplicit: false,
          archivedAt: null
        },
        select: {
          id: true
        }
      });
      expect(documentFindFirstMock).toHaveBeenCalledWith({
        where: {
          id: "doc_123",
          userId: "user_123",
          archivedAt: null
        },
        select: {
          id: true
        }
      });
      expect(projectDocumentFindFirstMock).toHaveBeenCalledWith({
        where: {
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          project: {
            userId: "user_123",
            archivedAt: null
          },
          document: {
            userId: "user_123",
            archivedAt: null
          }
        },
        select: {
          id: true,
          projectId: true,
          documentId: true,
          userId: true,
          addedBy: true,
          createdAt: true,
          updatedAt: true
        }
      });
      expect(projectDocumentDeleteManyMock).toHaveBeenCalledWith({
        where: {
          id: "membership_123",
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          project: {
            userId: "user_123",
            archivedAt: null
          },
          document: {
            userId: "user_123",
            archivedAt: null
          }
        }
      });
      expect(documentDeleteMock).not.toHaveBeenCalled();
      expect(documentDeleteManyMock).not.toHaveBeenCalled();
      expect(storageCleanupTaskCreateMock).not.toHaveBeenCalled();
    });

    it("does not remove membership when the project or document is not owned by the user", async () => {
      const projectDocumentFindFirstMock = jest.fn();
      const projectDocumentDeleteManyMock = jest.fn();
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
        },
        document: {
          findFirst: jest.fn().mockResolvedValue(null)
        },
        projectDocument: {
          findFirst: projectDocumentFindFirstMock,
          deleteMany: projectDocumentDeleteManyMock
        }
      });

      await expect(
        removeOwnedDocumentFromProject({
          projectId: "project_123",
          documentId: "doc_456",
          userId: "user_123"
        })
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404
      } satisfies Partial<AppError>);

      expect(projectDocumentFindFirstMock).not.toHaveBeenCalled();
      expect(projectDocumentDeleteManyMock).not.toHaveBeenCalled();
    });

    it("does not remove membership when the project is not owned by the user", async () => {
      const projectDocumentFindFirstMock = jest.fn();
      const projectDocumentDeleteManyMock = jest.fn();
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue(null)
        },
        document: {
          findFirst: jest.fn().mockResolvedValue({ id: "doc_123" })
        },
        projectDocument: {
          findFirst: projectDocumentFindFirstMock,
          deleteMany: projectDocumentDeleteManyMock
        }
      });

      await expect(
        removeOwnedDocumentFromProject({
          projectId: "project_456",
          documentId: "doc_123",
          userId: "user_123"
        })
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404
      } satisfies Partial<AppError>);

      expect(projectDocumentFindFirstMock).not.toHaveBeenCalled();
      expect(projectDocumentDeleteManyMock).not.toHaveBeenCalled();
    });

    it("returns a controlled not found when the membership does not exist", async () => {
      const projectDocumentDeleteManyMock = jest.fn();
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
        },
        document: {
          findFirst: jest.fn().mockResolvedValue({ id: "doc_123" })
        },
        projectDocument: {
          findFirst: jest.fn().mockResolvedValue(null),
          deleteMany: projectDocumentDeleteManyMock
        }
      });

      await expect(
        removeOwnedDocumentFromProject({
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123"
        })
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404
      } satisfies Partial<AppError>);

      expect(projectDocumentDeleteManyMock).not.toHaveBeenCalled();
    });

    it("returns a controlled not found when the guarded membership delete no longer matches", async () => {
      const projectDocumentDeleteManyMock = jest.fn().mockResolvedValue({ count: 0 });
      mockProjectDocumentTransaction({
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: "project_123" })
        },
        document: {
          findFirst: jest.fn().mockResolvedValue({ id: "doc_123" })
        },
        projectDocument: {
          findFirst: jest.fn().mockResolvedValue({
            id: "membership_123",
            projectId: "project_123",
            documentId: "doc_123",
            userId: "user_123",
            addedBy: "user_123",
            createdAt: new Date("2026-06-29T12:00:00.000Z"),
            updatedAt: new Date("2026-06-29T12:00:00.000Z")
          }),
          deleteMany: projectDocumentDeleteManyMock
        }
      });

      await expect(
        removeOwnedDocumentFromProject({
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123"
        })
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404
      } satisfies Partial<AppError>);

      expect(projectDocumentDeleteManyMock).toHaveBeenCalledWith({
        where: {
          id: "membership_123",
          projectId: "project_123",
          documentId: "doc_123",
          userId: "user_123",
          project: {
            userId: "user_123",
            archivedAt: null
          },
          document: {
            userId: "user_123",
            archivedAt: null
          }
        }
      });
    });
  });

  describe("listProjectSummariesForUser", () => {
    it("keeps project listing scoped to the owner and counts canonical memberships", async () => {
      const projectFindManyMock = jest.fn().mockReturnValue([
        {
          id: "project_123",
          userId: "user_123",
          name: "Transaction review",
          description: null,
          createdAt: new Date("2026-06-23T16:00:00.000Z"),
          updatedAt: new Date("2026-06-23T16:20:00.000Z"),
          _count: {
            projectDocuments: 2
          }
        }
      ]);
      const projectCountMock = jest.fn().mockReturnValue(1);
      const transactionMock = jest.fn(async (queries: unknown[]) => queries);

      getPrismaMock.mockReturnValue({
        $transaction: transactionMock,
        project: {
          findMany: projectFindManyMock,
          count: projectCountMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listProjectSummariesForUser("user_123", {
          query: "Transaction",
          sortBy: "created",
          skip: -10,
          take: 500
        })
      ).resolves.toEqual({
        projects: [
          {
            id: "project_123",
            name: "Transaction review",
            description: null,
            documentCount: 2,
            createdAt: "2026-06-23T16:00:00.000Z",
            updatedAt: "2026-06-23T16:20:00.000Z"
          }
        ],
        totalCount: 1,
        hasNextPage: false,
        totalCountExact: true
      });

      expect(projectFindManyMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          archivedAt: null,
          isImplicit: false,
          OR: [
            { id: "Transaction" },
            {
              name: {
                contains: "Transaction",
                mode: "insensitive"
              }
            }
          ]
        },
        select: {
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
        },
        orderBy: [
          { createdAt: "desc" },
          { updatedAt: "desc" }
        ],
        skip: 0,
        take: 100
      });
      expect(projectCountMock).toHaveBeenCalledWith({
        where: {
          userId: "user_123",
          archivedAt: null,
          isImplicit: false,
          OR: [
            { id: "Transaction" },
            {
              name: {
                contains: "Transaction",
                mode: "insensitive"
              }
            }
          ]
        }
      });
    });

    it("can skip the exact count query for list-page pagination", async () => {
      const projectFindManyMock = jest.fn().mockReturnValue([
        {
          id: "project_123",
          userId: "user_123",
          name: "Transaction review",
          description: null,
          createdAt: new Date("2026-06-23T16:00:00.000Z"),
          updatedAt: new Date("2026-06-23T16:20:00.000Z"),
          _count: {
            projectDocuments: 2
          }
        },
        {
          id: "project_456",
          userId: "user_123",
          name: "Lease review",
          description: null,
          createdAt: new Date("2026-06-24T16:00:00.000Z"),
          updatedAt: new Date("2026-06-24T16:20:00.000Z"),
          _count: {
            projectDocuments: 1
          }
        }
      ]);
      const projectCountMock = jest.fn();

      getPrismaMock.mockReturnValue({
        project: {
          findMany: projectFindManyMock,
          count: projectCountMock
        }
      } as unknown as ReturnType<typeof getPrisma>);

      await expect(
        listProjectSummariesForUser("user_123", {
          take: 1,
          includeTotalCount: false
        })
      ).resolves.toEqual({
        projects: [
          {
            id: "project_123",
            name: "Transaction review",
            description: null,
            documentCount: 2,
            createdAt: "2026-06-23T16:00:00.000Z",
            updatedAt: "2026-06-23T16:20:00.000Z"
          }
        ],
        totalCount: 2,
        hasNextPage: true,
        totalCountExact: false
      });

      expect(projectFindManyMock).toHaveBeenCalledWith(expect.objectContaining({
        skip: 0,
        take: 2
      }));
      expect(projectCountMock).not.toHaveBeenCalled();
    });
  });
});
