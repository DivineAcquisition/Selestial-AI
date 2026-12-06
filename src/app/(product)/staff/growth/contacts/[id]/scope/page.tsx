import type { Metadata } from "next";

import { GrowthScope } from "@/components/staff/growth/scope";

import type { Id } from "../../../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Setup plan · Growth" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GrowthScope prospectId={id as Id<"prospects">} />;
}
