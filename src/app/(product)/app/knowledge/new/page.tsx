import type { Metadata } from "next";
import { Suspense } from "react";

import { TeachSelestial } from "@/components/app/knowledge/teach";

export const metadata: Metadata = { title: "Teach Selestial · Company knowledge" };

export default function Page() {
  return (
    <Suspense>
      <TeachSelestial />
    </Suspense>
  );
}
