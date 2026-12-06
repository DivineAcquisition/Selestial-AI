import type { Metadata } from "next";

import { KnowledgeGuard } from "@/components/app/knowledge/guard";
import { KnowledgeSource } from "@/components/app/knowledge/sources";

export const metadata: Metadata = { title: "Source · Company knowledge" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <KnowledgeGuard>
      <KnowledgeSource sourceId={id} />
    </KnowledgeGuard>
  );
}
