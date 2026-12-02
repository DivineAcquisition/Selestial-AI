import type { Metadata } from "next";
import { Suspense } from "react";

import { Companies } from "@/components/staff/console";

export const metadata: Metadata = { title: "Companies" };

export default function Page() {
  // Companies reads ?q= and ?company= (the jump menu links here with both).
  return (
    <Suspense>
      <Companies />
    </Suspense>
  );
}
