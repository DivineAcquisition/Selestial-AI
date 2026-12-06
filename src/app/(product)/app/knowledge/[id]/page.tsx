import type { Metadata } from "next";

import { KnowledgeEntry } from "@/components/app/knowledge/entry";
import { KnowledgeGuard } from "@/components/app/knowledge/guard";

export const metadata: Metadata = { title: "Entry · Company knowledge" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <KnowledgeGuard>
      <KnowledgeEntry entryId={id} />
    </KnowledgeGuard>
  );
}
