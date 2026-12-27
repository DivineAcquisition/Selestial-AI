import type { Metadata } from "next";

import { VisitsScreen } from "@/components/app/prospector/visits";

export const metadata: Metadata = { title: "Visits · Prospector" };

/** Who is worth a visit today (docs/prospector/06-calls-and-visits.md). */
export default function Page() {
  return <VisitsScreen />;
}
