import type { Metadata } from "next";
import { Suspense } from "react";

import { GoogleSheetsScreen } from "@/components/app/integrations/google-sheets";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Google Sheets" };

export default function Page() {
  // Google sends the Owner back here with ?result=…&pending=…, read on the client.
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
      <GoogleSheetsScreen />
    </Suspense>
  );
}
