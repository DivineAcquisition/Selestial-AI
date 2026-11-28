import type { Metadata } from "next";

import { RecruiterStart } from "@/components/app/recruiter-start";

export const metadata: Metadata = { title: "Start Recruiter" };

export default function Page() {
  return <RecruiterStart />;
}
