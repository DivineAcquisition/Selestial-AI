import type { Metadata } from "next";

import { RecruiterSetupScreen } from "@/components/app/recruiter-setup/screen";

export const metadata: Metadata = { title: "Set up with Recruiter · Recruiter" };

export default function Page() {
  return <RecruiterSetupScreen />;
}
