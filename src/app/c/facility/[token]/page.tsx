import type { Metadata } from "next";

import { FacilityPage } from "@/components/public/facility-page";

export const metadata: Metadata = { title: "Your sites", robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <FacilityPage token={token} />;
}
