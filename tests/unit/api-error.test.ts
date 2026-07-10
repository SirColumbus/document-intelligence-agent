import { AppError, toApiError } from "@/lib/api-error";

function transientDatabaseError(): Error {
  const error = new Error("Can't reach database server at db.example.test:5432");
  error.name = "PrismaClientInitializationError";
  return error;
}

function sessionPoolExhaustedError(): Error {
  const error = new Error("Error querying the database: FATAL: (EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15");
  error.name = "PrismaClientUnknownRequestError";
  return error;
}

describe("api error mapping", () => {
  it("preserves controlled app errors", () => {
    expect(toApiError(new AppError("Project was not found.", "NOT_FOUND", 404))).toEqual({
      status: 404,
      body: {
        error: "Project was not found.",
        code: "NOT_FOUND",
        details: undefined
      }
    });
  });

  it("maps transient database connectivity failures to a safe 503", () => {
    expect(toApiError(transientDatabaseError())).toEqual({
      status: 503,
      body: {
        error: "Database is temporarily unavailable. Please try again.",
        code: "INTERNAL_ERROR"
      }
    });
  });

  it("maps transient Supabase session pool exhaustion to a safe 503", () => {
    expect(toApiError(sessionPoolExhaustedError())).toEqual({
      status: 503,
      body: {
        error: "Database is temporarily unavailable. Please try again.",
        code: "INTERNAL_ERROR"
      }
    });
  });

  it("keeps unexpected errors generic", () => {
    expect(toApiError(new Error("raw provider detail"))).toEqual({
      status: 500,
      body: {
        error: "Something went wrong. Please try again.",
        code: "INTERNAL_ERROR"
      }
    });
  });
});
