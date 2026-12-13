import type { Metadata } from "next";

import { ObjectiveDetail } from "@/components/app/objectives/detail";

import type { Id } from "../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Objective" };

export default async function Page({ params }: { params: Promise<{ objectiveId: string }> }) {
  const { objectiveId } = await params;
  return <ObjectiveDetail objectiveId={objectiveId as Id<"objectives">} />;
}
