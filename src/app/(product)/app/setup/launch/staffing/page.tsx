import type { Metadata } from "next";

import { StaffingPlanScreen } from "@/components/app/setup/launch/staffing";

export const metadata: Metadata = { title: "Seven-day staffing plan" };

export default function Page() {
  return <StaffingPlanScreen />;
}
