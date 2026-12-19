import type { Metadata } from "next";
import { Suspense } from "react";

import { IssueCards } from "@/components/app/issues/issue-cards";
import { IntegrationsScreen } from "@/components/app/screens/integrations";
import { ProviderReadiness } from "@/components/app/settings/provider-readiness";
import { SectionPage } from "@/components/app/settings/section-page";
import { Skeleton } from "@/components/ui/skeleton";
import { SetupHelpCard } from "@/components/app/tutorials/setup-help";
import { NeedHelp } from "@/components/app/help/need-help";

export const metadata: Metadata = { title: "Connected apps" };

export default function Page() {
  return (
    <SectionPage id="integrations">
      <IssueCards place="integrations" className="mb-5" />
      <SetupHelpCard tutorialId="setup-communication" placement="integrations.apps" className="mb-5" />
      <div className="mb-5">
        <ProviderReadiness />
      </div>
      {/* Google sends the Owner back here with ?result=…, read on the client. */}
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <IntegrationsScreen embedded />
      </Suspense>
      <NeedHelp area="email_connection" words="An inbox or app won't connect, or stopped syncing?" className="mt-6" />
    </SectionPage>
  );
}
