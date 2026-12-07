import { redirect } from "next/navigation";

/**
 * Prospector is coming soon (the Owner's decision of December 7, 2026), so its Conversations page leads to the coming-soon
 * page. At release this page renders <ProspectorConversationsScreen /> from @/components/app/prospector/conversations, inside <Suspense>.
 */
export default function Page() {
  redirect("/app/agents/prospector");
}
