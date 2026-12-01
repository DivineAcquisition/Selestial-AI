import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { OperationsWorkspace } from "@/components/staff/operations";
import { operationsViewFor } from "@/lib/staff/operations-views";

export const metadata: Metadata = { title: "Operations" };

/** One Operations view at its own address: /staff/operations/<view>. */
export default async function Page({ params }: { params: Promise<{ view: string }> }) {
  const { view } = await params;
  const found = operationsViewFor(view);
  if (!found) notFound();
  return <OperationsWorkspace view={found} />;
}
