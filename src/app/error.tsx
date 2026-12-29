"use client";

import { usePathname } from "next/navigation";

import { Recovery } from "@/components/app/recovery";
import { BookingRecovery } from "@/components/booking/recovery";

export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  // A cleaning company's booking pages, whose customers have never heard of Selestial.
  if (usePathname()?.startsWith("/b/")) return <BookingRecovery />;
  return <Recovery error={error} retry={retry} />;
}
