import type { Metadata } from "next";
import { Suspense } from "react";

import { CreativeStudio } from "@/components/app/creative/studio";

export const metadata: Metadata = { title: "Creative Studio · Marketing" };

export default function Page() {
  return (
    <Suspense>
      <CreativeStudio />
    </Suspense>
  );
}
