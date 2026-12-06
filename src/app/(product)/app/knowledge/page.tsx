import type { Metadata } from "next";

import { KnowledgeLibrary } from "@/components/app/knowledge/library";

export const metadata: Metadata = { title: "Company knowledge" };

export default function Page() {
  return <KnowledgeLibrary />;
}
