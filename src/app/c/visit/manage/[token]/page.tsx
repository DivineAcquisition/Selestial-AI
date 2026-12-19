import type { Metadata } from "next";

import { ManagePage } from "@/components/prospector/visit-page";

export const metadata: Metadata = { title: "Your walkthrough", robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ManagePage token={token} />;
}
