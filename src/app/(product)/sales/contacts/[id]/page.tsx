import type { Metadata } from "next";

import { GrowthContact } from "@/components/hq/sales/contact";

import type { Id } from "../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Contact" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <GrowthContact key={id} prospectId={id as Id<"prospects">} />;
}
