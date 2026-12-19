import type { Metadata } from "next";

import { VisitPage } from "@/components/prospector/visit-page";

export const metadata: Metadata = { title: "Walkthrough or quote", robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <VisitPage token={token} />;
}
