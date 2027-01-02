import type { Metadata } from "next";

import { RecurringVisits } from "@/components/app/recurring/visits";

export const metadata: Metadata = { title: "Visits · Recurring" };

export default function Page() {
  return <RecurringVisits />;
}
