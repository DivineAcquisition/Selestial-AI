import type { Metadata } from "next";

import { PartnerPrivacy } from "@/components/partners/documents";

export const metadata: Metadata = { title: "Partner privacy · Selestial Partners" };

export default function Page() {
  return <PartnerPrivacy />;
}
