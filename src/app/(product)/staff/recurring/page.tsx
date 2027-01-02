import type { Metadata } from "next";

import { RecurringHealthPage } from "@/components/staff/recurring-health";

export const metadata: Metadata = { title: "Recurring health" };

export default function Page() {
  return <RecurringHealthPage />;
}
