import type { Metadata } from "next";

import { QuotesProposalsScreen } from "@/components/app/sales/quotes-screen";

export const metadata: Metadata = { title: "Quotes & Proposals · Sales" };

export default function Page() {
  return <QuotesProposalsScreen />;
}
