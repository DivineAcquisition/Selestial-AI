import type { Metadata } from "next";

import { PartnerHelp } from "@/components/partners/documents";

export const metadata: Metadata = { title: "Partner help · Selestial Partners" };

export default function Page() {
  return <PartnerHelp />;
}
