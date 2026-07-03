import { redirect } from "next/navigation";

type LegacyPipelineDetailPageProps = {
  params: Promise<{
    pipelineId: string;
  }>;
};

export default async function LegacyPipelineDetailPage({ params }: LegacyPipelineDetailPageProps): Promise<never> {
  const { pipelineId } = await params;
  redirect(`/dashboard/documents/${encodeURIComponent(pipelineId)}`);
}
