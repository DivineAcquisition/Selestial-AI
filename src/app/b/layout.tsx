import type { Metadata } from "next";

import { BookingProviders } from "@/components/booking/live";
import { RELOAD_SCRIPT } from "@/components/booking/reload";

/**
 * Customer booking pages, on the link host. No sign-in: a published page anyone may open, and a private
 * link per booking. Never indexed, never passing their address on.
 */
/**
 * Every page here belongs to a cleaning company or to one customer's booking. A published form says its own company's
 * words ([handle]/[slug]/layout.tsx); the rest (a private booking link, an unsubscribe link, a company's texting pages)
 * are shown in a message as plain words, without Selestial's marketing art and without anything about the booking.
 */
const title = "Online booking";
const description = "Open this link to see your booking or choose how a company contacts you.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  applicationName: null,
  openGraph: { type: "website", title, description, images: [] },
  twitter: { card: "summary", title, description, images: [] },
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function BookingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: RELOAD_SCRIPT }} />
      <BookingProviders>{children}</BookingProviders>
    </>
  );
}
