import type { ApiErrorResponse, ApiSuccessResponse } from "@/types/api";

export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<ApiErrorResponse>;
  return typeof candidate.error === "string" && typeof candidate.code === "string";
}

export function isApiSuccessResponse<TData>(
  value: unknown,
  isData: (data: unknown) => data is TData
): value is ApiSuccessResponse<TData> {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<ApiSuccessResponse<TData>>;
  return isData(candidate.data);
}
