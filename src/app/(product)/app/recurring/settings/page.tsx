import type { Metadata } from "next";

import { RecurringSettings } from "@/components/app/recurring/settings";

export const metadata: Metadata = { title: "Settings · Recurring" };

export default function Page() {
  return <RecurringSettings />;
}
