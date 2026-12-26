import type { Metadata } from "next";

import { BuildingsScreen } from "@/components/app/clients/buildings";

export const metadata: Metadata = { title: "Buildings" };

export default function Page() {
  return <BuildingsScreen />;
}
