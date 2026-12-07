import { redirect } from "next/navigation";

/**
 * Prospector is coming soon (the Owner's decision of December 7, 2026), so its Adjust strategy page leads to the coming-soon
 * page. At release this page renders <ProspectorStrategyScreen /> from @/components/app/prospector/strategy, inside <Suspense>.
 */
export default function Page() {
  redirect("/app/agents/prospector");
}
