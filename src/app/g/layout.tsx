import type { Metadata } from "next";

import { BookingProviders } from "@/components/booking/live";

/**
 * Pages reached from a link in an email from Selestial's team (Growth). No sign-in: the link is the
 * authorization, so these pages are never indexed and never pass their address on.
 */
export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function GrowthLinkLayout({ children }: { children: React.ReactNode }) {
  // The same plain Convex connection the booking and notice pages use: nothing here is signed in.
  return <BookingProviders>{children}</BookingProviders>;
}
