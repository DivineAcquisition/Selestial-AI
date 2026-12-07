import { redirect } from "next/navigation";

/**
 * Prospector is coming soon (the Owner's decision of December 7, 2026), so its Accounts page leads to the coming-soon
 * page. At release this page renders <ProspectorAccountsScreen /> from @/components/app/prospector/accounts, inside <Suspense>.
 */
export default function Page() {
  redirect("/app/agents/prospector");
}
