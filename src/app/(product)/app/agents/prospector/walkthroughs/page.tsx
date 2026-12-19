import type { Metadata } from "next";

import { WalkthroughHoursScreen } from "@/components/app/prospector/walkthrough-hours";

export const metadata: Metadata = { title: "Walkthrough hours · Prospector" };

/** "Set up walkthroughs": when prospects may book a walkthrough from a Prospector email's link. */
export default function Page() {
  return <WalkthroughHoursScreen />;
}
