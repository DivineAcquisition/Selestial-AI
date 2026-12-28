import type { Metadata } from "next";

import { ProgramsScreen } from "@/components/app/setup/launch/programs";

export const metadata: Metadata = { title: "Repeat-business sequences" };

export default function Page() {
  return <ProgramsScreen />;
}
