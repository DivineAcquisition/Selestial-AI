import type { Metadata } from "next";
import { Suspense } from "react";

import { GrowthContacts } from "@/components/staff/growth/contacts";
import { ListSkeleton } from "@/components/staff/ui";

export const metadata: Metadata = { title: "Contacts · Growth" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <GrowthContacts />
    </Suspense>
  );
}
