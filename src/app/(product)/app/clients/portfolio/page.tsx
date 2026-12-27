import type { Metadata } from "next";

import { PortfolioScreen } from "@/components/app/clients/portfolio";

export const metadata: Metadata = { title: "Portfolio" };

export default function Page() {
  return <PortfolioScreen />;
}
