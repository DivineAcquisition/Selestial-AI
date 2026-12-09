import type { Metadata } from "next";

import { RunDetail } from "@/components/app/agent-runtime/runs";

import type { Id } from "../../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Agent run" };

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return <RunDetail runId={runId as Id<"agentRuns">} />;
}
