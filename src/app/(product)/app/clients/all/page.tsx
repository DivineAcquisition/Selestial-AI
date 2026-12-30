import type { Metadata } from "next";

import { EveryoneScreen } from "@/components/app/clients/everyone";

export const metadata: Metadata = { title: "Everyone" };

export default function Page() {
  return <EveryoneScreen />;
}
