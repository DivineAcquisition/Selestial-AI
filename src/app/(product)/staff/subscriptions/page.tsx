import type { Metadata } from "next";

import { SubscriptionsWorkspace } from "@/components/staff/subscriptions";

export const metadata: Metadata = { title: "Subscriptions" };

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <SubscriptionsWorkspace tab={tab === "waitlist" || tab === "releases" || tab === "partners" ? tab : "overview"} />;
}
