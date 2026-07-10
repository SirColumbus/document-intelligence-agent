import { forbidden } from "@/lib/api-error";
import type { TrustedAuthUser } from "@/lib/auth/trusted-auth-headers";

export const APP_ADMIN_ROLE = "admin";

function metadataHasAdminRole(metadata: Record<string, unknown> | undefined): boolean {
  return metadata?.role === APP_ADMIN_ROLE;
}

export function isAppAdmin(user: Pick<TrustedAuthUser, "app_metadata">): boolean {
  return metadataHasAdminRole(user.app_metadata);
}

export function requireAppAdmin(user: Pick<TrustedAuthUser, "app_metadata">): void {
  if (!isAppAdmin(user)) {
    throw forbidden();
  }
}
