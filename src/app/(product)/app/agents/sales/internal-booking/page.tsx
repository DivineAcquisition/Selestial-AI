import type { Metadata } from "next";

import { InternalBookingScreen } from "@/components/app/sales/internal-booking-screen";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";

export const metadata: Metadata = { title: "Internal Booking · Sales" };

export default function Page() {
  return (
    <>
      <SetupHelpCard tutorialId="setup-first-booking" placement="sales.internal_booking" className="mb-5" />
      <InternalBookingScreen />
    </>
  );
}
