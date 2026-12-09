import type { Metadata } from "next";

import { IntelligencePanel } from "@/components/staff/intelligence";

export const metadata: Metadata = { title: "Intelligence" };

export default function Page() {
  return <IntelligencePanel />;
}
