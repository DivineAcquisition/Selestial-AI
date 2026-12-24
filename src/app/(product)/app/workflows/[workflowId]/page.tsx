import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { WorkflowScreen } from "@/components/app/workflows/studio/screen";
import { builtInWorkflowHref } from "@/lib/app/workflows";

export const metadata: Metadata = { title: "Workflow" };

type Props = { params: Promise<{ workflowId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function Page({ params, searchParams }: Props) {
  const { workflowId } = await params;
  const builtIn = builtInWorkflowHref(decodeURIComponent(workflowId), await searchParams);
  if (builtIn) redirect(builtIn);
  return (
    <Suspense fallback={null}>
      <WorkflowScreen workflowId={decodeURIComponent(workflowId)} />
    </Suspense>
  );
}
