import type { Metadata } from "next";

import { TestKnowledge } from "@/components/app/knowledge/preview";

export const metadata: Metadata = { title: "Test what Selestial knows · Company knowledge" };

export default function Page() {
  return <TestKnowledge />;
}
