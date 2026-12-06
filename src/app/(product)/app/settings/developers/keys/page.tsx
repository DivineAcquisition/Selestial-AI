import type { Metadata } from "next";

import { DeveloperKeys } from "@/components/app/settings/developers/keys";
import { SectionPage } from "@/components/app/settings/section-page";

export const metadata: Metadata = { title: "API keys" };

export default function Page() {
  return (
    <SectionPage id="developers">
      <DeveloperKeys />
    </SectionPage>
  );
}
