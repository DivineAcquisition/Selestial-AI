import type { Metadata } from "next";

import { AgentUsage } from "@/components/app/knowledge/usage";

export const metadata: Metadata = { title: "Agent usage · Company knowledge" };

export default function Page() {
  return <AgentUsage />;
}
