import type { Metadata } from "next";

import { SupportDesk } from "@/components/staff/support-desk";

export const metadata: Metadata = { title: "Support" };

export default function Page() {
  return <SupportDesk />;
}
