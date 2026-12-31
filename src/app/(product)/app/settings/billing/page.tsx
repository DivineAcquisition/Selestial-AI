import type { Metadata } from "next";

import { PlanBilling } from "@/components/app/settings/billing";
import { SectionPage } from "@/components/app/settings/section-page";
import { NeedHelp } from "@/components/app/help/need-help";
import { HelpSuggestion } from "@/components/app/help/suggestion";

export const metadata: Metadata = { title: "Plan & usage" };

export default function Page() {
  return (
    <SectionPage id="billing" brief>
      <HelpSuggestion place="billing" className="mb-5" />
      <PlanBilling />
      <NeedHelp area="billing_plan" words="A charge you don't recognise, or your plan looks wrong?" className="mt-6" />
    </SectionPage>
  );
}
