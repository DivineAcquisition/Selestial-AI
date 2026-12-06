import type { Metadata } from "next";

import { HiringSetupScreen } from "@/components/app/screens/recruiter/hiring-setup";

export const metadata: Metadata = { title: "Playbook · Recruiter" };

export default function Page() {
  return <HiringSetupScreen />;
}
