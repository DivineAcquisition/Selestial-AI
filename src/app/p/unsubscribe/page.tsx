import type { Metadata } from "next";

import { ProspectingUnsubscribe } from "@/components/prospector/unsubscribe";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

/** The opt-out link in a company's prospecting email. The key is in the address's fragment and never reaches the server. */
export default function Page() {
  return <ProspectingUnsubscribe />;
}
