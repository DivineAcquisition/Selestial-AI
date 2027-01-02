import type { Metadata } from "next";

import { RecurringMemberships } from "@/components/app/recurring/memberships";

export const metadata: Metadata = { title: "Memberships · Recurring" };

export default function Page() {
  return <RecurringMemberships />;
}
