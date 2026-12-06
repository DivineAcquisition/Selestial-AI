import type { Metadata } from "next";

import { DevelopersConsole } from "@/components/staff/developers";

export const metadata: Metadata = { title: "Developers" };

export default function Page() {
  return <DevelopersConsole />;
}
