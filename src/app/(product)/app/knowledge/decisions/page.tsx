import type { Metadata } from "next";

import { DecisionReview } from "@/components/app/knowledge/decisions";

export const metadata: Metadata = { title: "Decision review · Company knowledge" };

export default function Page() {
  return <DecisionReview />;
}
