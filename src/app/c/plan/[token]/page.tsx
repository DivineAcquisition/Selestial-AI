import type { Metadata } from "next";

import { PlanPage } from "@/components/public/plan-page";

export const metadata: Metadata = { title: "Your cleaning plan", robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PlanPage token={token} />;
}
