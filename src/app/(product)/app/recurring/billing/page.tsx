import type { Metadata } from "next";

import { RecurringBilling } from "@/components/app/recurring/billing";

export const metadata: Metadata = { title: "Billing · Recurring" };

export default function Page() {
  return <RecurringBilling />;
}
