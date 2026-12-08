import type { Metadata } from "next";
import { Suspense } from "react";

import { RecruiterStart } from "@/components/app/recruiter-start";

export const metadata: Metadata = { title: "Start Recruiter" };

export default function Page() {
  // RecruiterStart reads the address (?billing=returned&purchase=…) after a payment page.
  return (
    <Suspense fallback={null}>
      <RecruiterStart />
    </Suspense>
  );
}
