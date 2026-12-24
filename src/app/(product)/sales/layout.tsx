import type { Metadata } from "next";

import { Hq } from "@/components/hq/frame";

export const metadata: Metadata = { title: { default: "Sales", template: "%s · Selestial HQ" } };

export default function SalesLayout({ children }: { children: React.ReactNode }) {
  return <Hq>{children}</Hq>;
}
