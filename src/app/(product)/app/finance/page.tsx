import type { Metadata } from "next";

import { FinanceScreen } from "@/components/app/finance/finance-screen";

export const metadata: Metadata = { title: "Revenue" };

export default function Page() {
  return <FinanceScreen />;
}
