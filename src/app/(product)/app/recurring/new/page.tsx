import type { Metadata } from "next";

import { NewPlan } from "@/components/app/recurring/new-plan";

export const metadata: Metadata = { title: "New plan · Recurring" };

export default function Page() {
  return <NewPlan />;
}
