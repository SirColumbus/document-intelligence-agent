import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/supabase-server";
import { listProjectSummariesForUser } from "@/lib/services/project-service";

export default async function MatrixPage(): Promise<JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth?mode=login");
  }

  const { projects } = await listProjectSummariesForUser(user.id, { take: 1 });
  const firstProject = projects[0];
  if (!firstProject) {
    redirect("/dashboard/projects");
  }

  redirect(`/dashboard/projects/${firstProject.id}?view=matrix`);
}
