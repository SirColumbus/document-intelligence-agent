import { SignOutButton } from "@/components/auth/sign-out-button";
import { getOptionalSupabasePublicConfig } from "@/lib/env";

export function SignOutControl(): JSX.Element | null {
  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return null;
  }

  return <SignOutButton config={config} />;
}
