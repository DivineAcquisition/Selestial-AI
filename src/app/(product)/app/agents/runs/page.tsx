import type { Metadata } from "next";

import { RunList } from "@/components/app/agent-runtime/runs";

export const metadata: Metadata = { title: "Agent runs" };

export default function Page() {
  return <RunList />;
}
