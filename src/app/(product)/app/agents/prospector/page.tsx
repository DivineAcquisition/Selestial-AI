import type { Metadata } from "next";

import { ComingSoonAgentPage } from "@/components/app/coming-soon/agent-page";
import { COMING_SOON } from "@/lib/app/coming-soon";

export const metadata: Metadata = { title: "Prospector · Coming soon" };

/**
 * Prospector is coming soon (the Owner's decision of December 7, 2026). Its screens are built and tested
 * (@/components/app/prospector); at release this page renders <ProspectorOverviewScreen /> again.
 */
export default function Page() {
  return <ComingSoonAgentPage agent={COMING_SOON.prospector!} />;
}
