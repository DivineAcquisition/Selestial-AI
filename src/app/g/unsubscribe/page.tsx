import type { Metadata } from "next";

import { GrowthUnsubscribe } from "@/components/growth/unsubscribe";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

/** The unsubscribe link in an email from Selestial's team. The token is in the address's fragment and never reaches the server. */
export default function Page() {
  return <GrowthUnsubscribe />;
}
