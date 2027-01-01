import type { Metadata } from "next";
import { Suspense } from "react";

import { BookingFormsHome } from "@/components/app/booking/home";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";

export const metadata: Metadata = { title: "Booking Forms · Sales" };

export default function Page() {
  return (
    <Suspense>
      <SetupHelpCard tutorialId="setup-booking-form" placement="sales.booking_forms" className="mb-5" />
      <BookingFormsHome />
    </Suspense>
  );
}
