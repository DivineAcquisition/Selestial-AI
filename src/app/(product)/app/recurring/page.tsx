import type { Metadata } from "next";

import { RecurringOverview } from "@/components/app/recurring/overview";

export const metadata: Metadata = { title: "Recurring" };

export default function Page() {
  return <RecurringOverview />;
}
