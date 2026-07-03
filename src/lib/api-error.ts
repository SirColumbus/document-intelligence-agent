import type { ApiErrorCode, ApiErrorResponse } from "@/types/api";
import { isTransientDatabaseError } from "@/lib/server/database-errors";

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, code: ApiErrorCode, status: number, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toApiError(error: unknown): { body: ApiErrorResponse; status: number } {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: {
        error: error.message,
        code: error.code,
        details: error.details
      }
    };
  }

  if (isTransientDatabaseError(error)) {
    return {
      status: 503,
      body: {
        error: "Database is temporarily unavailable. Please try again.",
        code: "INTERNAL_ERROR"
      }
    };
  }

  return {
    status: 500,
    body: {
      error: "Something went wrong. Please try again.",
      code: "INTERNAL_ERROR"
    }
  };
}

export function badRequest(message: string, details?: unknown): AppError {
  return new AppError(message, "BAD_REQUEST", 400, details);
}

export function unauthorized(): AppError {
  return new AppError("You must be signed in to continue.", "UNAUTHORIZED", 401);
}

export function authNotConfigured(): AppError {
  return new AppError("Authentication is not configured for this environment.", "INTERNAL_ERROR", 500);
}

export function authProviderUnavailable(): AppError {
  return new AppError("Authentication provider is temporarily unavailable. Please try again.", "INTERNAL_ERROR", 503);
}

export function databaseNotConfigured(): AppError {
  return new AppError("Database access is not configured for this environment.", "INTERNAL_ERROR", 500);
}

export function storageNotConfigured(): AppError {
  return new AppError("Private file storage is not configured for this environment.", "INTERNAL_ERROR", 500);
}

export function forbidden(): AppError {
  return new AppError("You do not have access to this resource.", "FORBIDDEN", 403);
}

export function notFound(resource = "Resource"): AppError {
  return new AppError(`${resource} was not found.`, "NOT_FOUND", 404);
}
