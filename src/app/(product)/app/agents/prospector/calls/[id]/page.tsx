import type { Metadata } from "next";

import { CallScreen } from "@/components/app/prospector/calls";

export const metadata: Metadata = { title: "Call · Prospector" };

/** One call: who to ask for, what to open with and how it went (docs/prospector/06-calls-and-visits.md). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CallScreen id={id} />;
}
