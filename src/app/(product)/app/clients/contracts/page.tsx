import type { Metadata } from "next";

import { ContractsScreen } from "@/components/app/buildings/contracts";

export const metadata: Metadata = { title: "Contracts" };

export default function Page() {
  return <ContractsScreen />;
}
