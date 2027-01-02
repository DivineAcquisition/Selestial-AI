import type { Metadata } from "next";

import { SalesConversationsScreen } from "@/components/app/screens/sales-agent/conversations";

export const metadata: Metadata = { title: "Conversations · Sales" };

export default function Page() {
  return <SalesConversationsScreen />;
}
