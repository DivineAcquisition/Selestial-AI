import type { Metadata } from "next";

import { DeveloperUsage } from "@/components/app/settings/developers/usage";
import { SectionPage } from "@/components/app/settings/section-page";

export const metadata: Metadata = { title: "API usage & logs" };

export default function Page() {
  return (
    <SectionPage id="developers">
      <DeveloperUsage />
    </SectionPage>
  );
}
