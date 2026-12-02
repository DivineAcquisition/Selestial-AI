import type { Metadata } from "next";

import { StaffDashboard } from "@/components/staff/overview";

export const metadata: Metadata = { title: "Dashboard" };

export default function Page() {
  return <StaffDashboard />;
}
