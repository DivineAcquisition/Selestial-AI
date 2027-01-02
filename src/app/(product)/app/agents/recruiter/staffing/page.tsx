import type { Metadata } from "next";
import { Suspense } from "react";

import { StaffingRequestsScreen } from "@/components/app/screens/recruiter/staffing";

export const metadata: Metadata = { title: "Staffing requests · Recruiter" };

export default function Page() {
  return (
    <Suspense>
      <StaffingRequestsScreen />
    </Suspense>
  );
}
