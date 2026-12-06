import type { Metadata } from "next";

import { NeedsReview } from "@/components/app/knowledge/review";

export const metadata: Metadata = { title: "Needs review · Company knowledge" };

export default function Page() {
  return <NeedsReview />;
}
