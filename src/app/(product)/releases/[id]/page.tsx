import type { Metadata } from "next";

import { ReleaseEdition } from "@/components/hq/releases/edition";

export const metadata: Metadata = { title: "Edition" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ReleaseEdition id={(await params).id} />;
}
