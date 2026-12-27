import type { Metadata } from "next";

import { CallsScreen } from "@/components/app/prospector/calls";

export const metadata: Metadata = { title: "Calls · Prospector" };

/** Who is worth a call today (docs/prospector/06-calls-and-visits.md). */
export default function Page() {
  return <CallsScreen />;
}
