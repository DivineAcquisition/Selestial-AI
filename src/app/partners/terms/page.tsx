import type { Metadata } from "next";

import { PartnerTerms } from "@/components/partners/documents";

export const metadata: Metadata = { title: "Program terms · Selestial Partners" };

export default function Page() {
  return <PartnerTerms />;
}
