import type { Metadata } from "next";

import { DoorScreen } from "@/components/app/prospector/visits";

export const metadata: Metadata = { title: "Visit · Prospector" };

/** One visit: who to ask for, what to open with and how it went (docs/prospector/06-calls-and-visits.md). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DoorScreen id={id} />;
}
