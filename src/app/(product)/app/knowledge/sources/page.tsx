import type { Metadata } from "next";

import { KnowledgeSources } from "@/components/app/knowledge/sources";

export const metadata: Metadata = { title: "Sources · Company knowledge" };

export default function Page() {
  return <KnowledgeSources />;
}
