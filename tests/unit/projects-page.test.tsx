import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { ProjectResults } from "@/app/(workspace)/dashboard/projects/page";
import { listProjectSummariesForUser } from "@/lib/services/project-service";
import { logServerError } from "@/lib/server/logger";

jest.mock("@/components/create-project-dialog", () => ({
  CreateProjectDialog: () => <button type="button">New project</button>
}));

jest.mock("@/components/project-card-actions", () => ({
  ProjectCardActions: () => null
}));

jest.mock("@/components/project-filter-bar", () => ({
  ProjectFilterBar: () => null
}));

jest.mock("@/lib/services/project-service", () => ({
  listProjectSummariesForUser: jest.fn()
}));

jest.mock("@/lib/server/logger", () => ({
  logServerError: jest.fn()
}));

const listProjectSummariesForUserMock = listProjectSummariesForUser as jest.MockedFunction<
  typeof listProjectSummariesForUser
>;
const logServerErrorMock = logServerError as jest.MockedFunction<typeof logServerError>;

function transientProjectListError(): Error {
  return Object.assign(new Error("Can't reach database server at `aws-0-eu-west-1.pooler.supabase.com:5432`"), {
    code: "P1001",
    name: "PrismaClientKnownRequestError"
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

test("renders a controlled project list fallback when the database is temporarily unavailable", async () => {
  const databaseError = transientProjectListError();
  listProjectSummariesForUserMock.mockRejectedValue(databaseError);

  render(await ProjectResults({
    query: "",
    sort: "updated",
    userId: "user_123"
  }));

  expect(screen.getByText("Projects are temporarily unavailable")).toBeVisible();
  expect(screen.getByText("The database connection is not responding. Refresh in a moment; your projects have not been changed.")).toBeVisible();
  expect(listProjectSummariesForUserMock).toHaveBeenCalledTimes(3);
  expect(logServerErrorMock).toHaveBeenCalledWith("Project list temporarily unavailable.", databaseError, {
    route: "dashboard_projects"
  });
});
