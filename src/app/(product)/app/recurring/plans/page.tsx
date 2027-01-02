import type { Metadata } from "next";

import { RecurringPlans } from "@/components/app/recurring/plans";

export const metadata: Metadata = { title: "Plans · Recurring" };

export default function Page() {
  return <RecurringPlans />;
}
