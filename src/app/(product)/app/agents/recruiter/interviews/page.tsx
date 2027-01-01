import type { Metadata } from "next";

import { InterviewsScreen } from "@/components/app/screens/recruiter/interviews";

export const metadata: Metadata = { title: "Interviews · Recruiter" };

export default function Page() {
  return <InterviewsScreen />;
}
