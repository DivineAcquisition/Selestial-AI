import type { Metadata } from "next";

import { FinanceCompany } from "@/components/staff/finance";

import type { Id } from "../../../../../../convex/_generated/dataModel";

export const metadata: Metadata = { title: "Company finance" };

/** One company's financial timeline at its own address: /staff/finance/<companyId>. */
export default async function Page({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return <FinanceCompany companyId={companyId as Id<"companies">} />;
}
