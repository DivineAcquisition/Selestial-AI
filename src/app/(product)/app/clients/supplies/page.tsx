import type { Metadata } from "next";

import { SuppliesScreen } from "@/components/app/clients/supplies";

export const metadata: Metadata = { title: "Supplies and work orders" };

export default function Page() {
  return <SuppliesScreen />;
}
