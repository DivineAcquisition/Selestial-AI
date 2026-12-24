import type { Metadata } from "next";

import { BookedCalls } from "@/components/hq/sales/booked-calls";

export const metadata: Metadata = { title: "Booked calls" };

export default function Page() {
  return <BookedCalls />;
}
