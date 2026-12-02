import type { Metadata } from "next";

import { HelpRequestPage } from "@/components/app/help/workspace";

export const metadata: Metadata = { title: "Support request" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HelpRequestPage requestId={id} />;
}
