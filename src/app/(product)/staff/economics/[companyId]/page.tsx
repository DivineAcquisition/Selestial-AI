import type { Metadata } from "next";

import { EconomicsCompany } from "@/components/staff/economics";

import type { Id } from "../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Company economics" };

/** One company's economics at its own address: /staff/economics/<companyId>. */
export default async function Page({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return <EconomicsCompany companyId={companyId as Id<"companies">} />;
}
