import type { Metadata } from "next";

import { ContractsScreen } from "@/components/app/clients/contracts";

export const metadata: Metadata = { title: "Contracts" };

export default function Page() {
  return <ContractsScreen />;
}
