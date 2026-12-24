import type { Metadata } from "next";

import { GrowthScope } from "@/components/hq/sales/scope";

import type { Id } from "../../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Setup plan" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GrowthScope prospectId={id as Id<"prospects">} />;
}
