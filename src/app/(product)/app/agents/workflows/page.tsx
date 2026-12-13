import type { Metadata } from "next";

import { AllWorkflows } from "@/components/app/workflows/all-workflows";

export const metadata: Metadata = { title: "All workflows" };

export default function Page() {
  return <AllWorkflows />;
}
