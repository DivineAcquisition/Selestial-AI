import type { Metadata } from "next";

import { DeveloperOverview } from "@/components/app/settings/developers/overview";
import { SectionPage } from "@/components/app/settings/section-page";

export const metadata: Metadata = { title: "Developer access" };

export default function Page() {
  return (
    <SectionPage id="developers">
      <DeveloperOverview />
    </SectionPage>
  );
}
