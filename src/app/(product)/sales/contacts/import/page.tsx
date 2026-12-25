import type { Metadata } from "next";
import { Suspense } from "react";

import { GrowthImport } from "@/components/hq/sales/import";
import { ListSkeleton } from "@/components/staff/ui";

export const metadata: Metadata = { title: "Import contacts" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <GrowthImport />
    </Suspense>
  );
}
