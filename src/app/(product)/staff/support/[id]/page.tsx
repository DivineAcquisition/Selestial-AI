import type { Metadata } from "next";

import { SupportRequestDetail } from "@/components/staff/support-desk";

export const metadata: Metadata = { title: "Support request" };

export default function Page() {
  return <SupportRequestDetail />;
}
